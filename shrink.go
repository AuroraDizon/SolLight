package main

/* Make videos smaller (Server files › Make smaller…).
   A video is saved again in a newer, more efficient format (H.265, or AV1), on the graphics card
   when there's one that can (NVIDIA, Intel, AMD), otherwise on the processor. Sound tracks,
   subtitles, chapters and fonts are copied as they are.

   Nothing is ever replaced on its own: the new copy is made beside the original as
   "<name> (smaller).<ext>", checked (it plays all the way through, same length, same sound and
   subtitle tracks), and dropped again if it isn't clearly smaller. The person then chooses, per
   video: use the smaller one (the original is deleted and the new one takes its name), keep both,
   or throw the new one away.

   The same engine runs in two places: on the server, for the server's folders, and in the desktop
   app, for this PC's folders and for the server's folders worked on by this PC's graphics card
   (it reads the video from the server, converts it here and sends the new copy back). */

import (
	"archive/zip"
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

type shrinkItem struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	Where    string  `json:"where"` // the folder, for the list
	State    string  `json:"state"` // estimating, estimated, queued, working, checking, sending, ready, done, kept, discarded, skipped, notworth, failed, stopped
	Why      string  `json:"why,omitempty"`
	Codec    string  `json:"codec,omitempty"`
	Height   int     `json:"height,omitempty"`
	Size     int64   `json:"size"`
	Est      int64   `json:"est,omitempty"` // about how big the new copy will be
	NewSize  int64   `json:"newSize,omitempty"`
	NewName  string  `json:"newName,omitempty"`
	Duration float64 `json:"duration,omitempty"`
	Progress float64 `json:"progress,omitempty"` // 0..1
	Speed    string  `json:"speed,omitempty"`
	By       string  `json:"by,omitempty"` // what does the work: the graphics card, or the (slow) processor
	Format   string  `json:"format"`       // hevc | av1
	Quality  string  `json:"quality"`      // smaller | balanced | best
	Remote   bool    `json:"remote,omitempty"`
	Started  int64   `json:"started,omitempty"`
	Left     int64   `json:"left,omitempty"` // seconds still to go on this one (only once the speed has settled)
	Gone     bool    `json:"gone,omitempty"` // ready, but the new copy isn't there under its name any more (renamed, moved or deleted by hand)

	dir  string    // local: the folder the video is in
	auto bool      // Start was pressed while it was still being estimated: it goes in line once it is
	srv  *srvFiles // remote: the server, and srvPath the folder on it
	srvP string
	pr   *shrinkProbe

	deciding bool // a choice is being carried out, so a second click can't start it again
}

type shrinkEngine struct {
	mu      sync.Mutex
	items   []*shrinkItem
	busy    bool
	cancel  context.CancelFunc
	cur     string
	encs    map[string]string // format → the encoder found
	encsAt  time.Time
	encTest sync.Mutex // one round of tests at a time
	encWhat string     // "NVIDIA graphics card" …
	encWhy  string     // there's an NVIDIA card, but it can't be used: what ffmpeg said
	tmp     string     // where remote work is kept while it's made (the desktop app)
	rate    float64    // seconds of video done per second, from the last one that ran long enough
	saved   int64      // bytes saved by "Use the new one" (those videos leave the list, so it's kept here)
}

var hubShrink = &shrinkEngine{}
var deskShrink = &shrinkEngine{}

func (e *shrinkEngine) working() bool { e.mu.Lock(); defer e.mu.Unlock(); return e.busy }

func ffmpegOK() bool { return haveTool("ffmpeg") && haveTool("ffprobe") }

// ---------------------------------------------------------------- encoders

var encOrder = map[string][]string{
	"hevc": {"hevc_nvenc", "hevc_qsv", "hevc_amf", "libx265"},
	"av1":  {"av1_nvenc", "av1_qsv", "av1_amf", "libsvtav1"},
	"h264": {"h264_nvenc", "h264_qsv", "h264_amf", "libx264"},
}

func encLabel(e string) string {
	switch {
	case strings.HasSuffix(e, "_nvenc"):
		return "NVIDIA graphics card"
	case strings.HasSuffix(e, "_qsv"):
		return "Intel graphics"
	case strings.HasSuffix(e, "_amf"):
		return "AMD graphics card"
	}
	return "processor (slow)"
}

// the encoders that really work here: a tiny test picture through each (a card that's too old says no)
func (e *shrinkEngine) encoders() map[string]string {
	e.encTest.Lock()
	defer e.encTest.Unlock()
	e.mu.Lock()
	onCard := e.encs["hevc"] != "" && e.encs["hevc"] != "libx265"
	keep := 10 * time.Minute
	if e.encWhy != "" && !onCard {
		keep = 2 * time.Minute // an NVIDIA card may only have been busy, or just coming back
	}
	// A card that worked isn't tested again in the middle of a list: it's busy then, a failed test would
	// give the rest of the list to the processor.
	if e.encs != nil && (e.busy && onCard || time.Since(e.encsAt) < keep) {
		m := e.encs
		e.mu.Unlock()
		return m
	}
	e.mu.Unlock()
	m, why := map[string]string{}, ""
	if !ffmpegOK() {
		return m // not remembered: it may be on its way
	}
	try := func(enc string) (string, error) {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		said, err := tiedOutput(quiet(exec.CommandContext(ctx, toolPath("ffmpeg"), "-hide_banner", "-loglevel", "error", "-nostdin",
			"-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25", "-frames:v", "10", "-c:v", enc, "-f", "null", "-")))
		return string(said), err
	}
	for _, f := range []string{"hevc", "h264", "av1"} {
		for _, enc := range encOrder[f] {
			said, err := try(enc)
			if err != nil && enc == "hevc_nvenc" && !strings.Contains(strings.ToLower(said), "driver") && gpuName() != "" {
				time.Sleep(2 * time.Second) // there is a card: a second chance before the slow way
				said, err = try(enc)
			}
			if err == nil {
				m[f] = enc
				break
			}
			if enc == "hevc_nvenc" {
				if why = strings.TrimSpace(said); why == "" {
					why = err.Error()
				}
			}
		}
	}
	e.mu.Lock()
	e.encs, e.encsAt = m, time.Now()
	e.encWhat, e.encWhy = encLabel(m["hevc"]), why
	e.mu.Unlock()
	return m
}

// tiedOutput runs a helper that ends with Sol Light, and gives what it said
func tiedOutput(c *exec.Cmd) ([]byte, error) {
	var b bytes.Buffer
	c.Stdout, c.Stderr = &b, &b
	if err := c.Start(); err != nil {
		return nil, err
	}
	tie(c.Process)
	err := c.Wait()
	return b.Bytes(), err
}

func gpuName() string {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, err := quiet(exec.CommandContext(ctx, "nvidia-smi", "--query-gpu=name", "--format=csv,noheader")).Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(strings.SplitN(string(out), "\n", 2)[0])
}

// quality: what each choice means for each encoder (lower numbers: better and bigger)
func encArgs(enc, quality string, tenBit bool) []string {
	q := map[string][3]int{ // smaller, balanced, best
		"hevc_nvenc": {30, 27, 23}, "hevc_qsv": {28, 25, 21}, "hevc_amf": {29, 26, 22}, "libx265": {26, 23, 20},
		"av1_nvenc": {38, 34, 29}, "av1_qsv": {34, 30, 25}, "av1_amf": {38, 34, 29}, "libsvtav1": {38, 33, 28},
		"h264_nvenc": {27, 23, 19}, "h264_qsv": {27, 23, 19}, "h264_amf": {27, 23, 20}, "libx264": {24, 21, 18},
	}[enc]
	i := map[string]int{"smaller": 0, "balanced": 1, "best": 2}[quality]
	if quality == "" {
		i = 1
	}
	v := strconv.Itoa(q[i])
	var a []string
	switch enc {
	case "h264_nvenc", "h264_qsv", "h264_amf", "libx264": // H.264: the kind every device plays, so 8-bit only
		switch enc {
		case "h264_nvenc":
			a = []string{"-preset", "p6", "-tune", "hq", "-rc", "vbr", "-cq", v, "-b:v", "0", "-spatial-aq", "1"}
		case "h264_qsv":
			a = []string{"-preset", "slower", "-global_quality", v}
		case "h264_amf":
			a = []string{"-quality", "quality", "-rc", "cqp", "-qp_i", v, "-qp_p", v, "-qp_b", v}
		default:
			a = []string{"-preset", "medium", "-crf", v}
		}
		a = append(a, "-pix_fmt", "yuv420p", "-profile:v", "high")
	case "hevc_nvenc", "av1_nvenc":
		a = []string{"-preset", "p6", "-tune", "hq", "-rc", "vbr", "-cq", v, "-b:v", "0", "-spatial-aq", "1", "-temporal-aq", "1", "-rc-lookahead", "32"}
		if tenBit {
			a = append(a, "-pix_fmt", "p010le")
			if enc == "hevc_nvenc" {
				a = append(a, "-profile:v", "main10")
			}
		}
	case "hevc_qsv", "av1_qsv":
		a = []string{"-preset", "slower", "-global_quality", v}
		if tenBit {
			a = append(a, "-pix_fmt", "p010le")
		}
	case "hevc_amf", "av1_amf":
		a = []string{"-quality", "quality", "-rc", "cqp", "-qp_i", v, "-qp_p", v}
		if enc == "hevc_amf" {
			a = append(a, "-qp_b", v)
		}
	case "libx265":
		a = []string{"-preset", "medium", "-crf", v, "-x265-params", "log-level=error"}
		if tenBit {
			a = append(a, "-pix_fmt", "yuv420p10le")
		}
	case "libsvtav1":
		a = []string{"-preset", "6", "-crf", v}
		if tenBit {
			a = append(a, "-pix_fmt", "yuv420p10le")
		}
	}
	return append([]string{"-c:V:0", enc}, a...)
}

// ---------------------------------------------------------------- looking at a video

type shrinkProbe struct {
	Duration       float64
	Size           int64
	Video, PixFmt  string
	Transfer       string
	Height         int
	Audios, Subs   int
	AudioBits      float64 // bits per second of all the sound tracks together (a guess when the file doesn't say)
	SubCodecs      []string
	FirstIsPicture bool
}

func probeAny(ctx context.Context, in []string) (*shrinkProbe, error) {
	args := append([]string{"-v", "error", "-print_format", "json", "-show_format", "-show_streams"}, in...)
	out, err := quiet(exec.CommandContext(ctx, toolPath("ffprobe"), args...)).Output()
	if err != nil {
		return nil, errors.New("ffprobe couldn't read it")
	}
	var j struct {
		Format struct {
			Duration string `json:"duration"`
			Size     string `json:"size"`
		} `json:"format"`
		Streams []struct {
			Type     string            `json:"codec_type"`
			Codec    string            `json:"codec_name"`
			PixFmt   string            `json:"pix_fmt"`
			Transfer string            `json:"color_transfer"`
			Height   int               `json:"height"`
			BitRate  string            `json:"bit_rate"`
			Tags     map[string]string `json:"tags"`
			Disp     map[string]int    `json:"disposition"`
		} `json:"streams"`
	}
	if json.Unmarshal(out, &j) != nil {
		return nil, errors.New("ffprobe couldn't read it")
	}
	p := &shrinkProbe{}
	p.Duration, _ = strconv.ParseFloat(j.Format.Duration, 64)
	p.Size, _ = strconv.ParseInt(j.Format.Size, 10, 64)
	for _, s := range j.Streams {
		switch s.Type {
		case "video":
			if s.Disp["attached_pic"] == 1 {
				continue
			}
			if p.Video == "" {
				p.Video, p.PixFmt, p.Transfer, p.Height = s.Codec, s.PixFmt, s.Transfer, s.Height
			}
		case "audio":
			p.Audios++
			br, _ := strconv.ParseFloat(s.BitRate, 64)
			if br == 0 {
				for k, v := range s.Tags {
					if strings.HasPrefix(strings.ToUpper(k), "BPS") {
						br, _ = strconv.ParseFloat(v, 64)
					}
				}
			}
			if br == 0 {
				br = 384000
			}
			p.AudioBits += br
		case "subtitle":
			p.Subs++
			p.SubCodecs = append(p.SubCodecs, s.Codec)
		}
	}
	if p.Video == "" {
		return nil, errors.New("there's no picture in it")
	}
	return p, nil
}

func (p *shrinkProbe) tenBit() bool {
	return strings.Contains(p.PixFmt, "10") || strings.Contains(p.PixFmt, "12")
}
func (p *shrinkProbe) hdr() bool {
	return p.Transfer == "smpte2084" || p.Transfer == "arib-std-b67"
}

// the new copy's ending: MP4 stays MP4 (it plays straight in browsers), everything else becomes MKV
func shrinkExt(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".mp4", ".m4v", ".mov":
		return ".mp4"
	}
	return ".mkv"
}

func newCopyName(name, format string, i int) string {
	tag := "smaller"
	if format == "h264" {
		tag = "H.264"
	}
	if i > 1 {
		tag += " " + strconv.Itoa(i)
	}
	return strings.TrimSuffix(name, filepath.Ext(name)) + " (" + tag + ")" + shrinkExt(name)
}

// ---------------------------------------------------------------- the engine

func (e *shrinkEngine) find(id string) *shrinkItem {
	for _, it := range e.items {
		if it.ID == id {
			return it
		}
	}
	return nil
}

// state: the list, with times left worked out from the speed so far. A time shows only after half a
// minute of work and 2% done, so the first wild guesses never do.
func (e *shrinkEngine) state() map[string]any {
	e.mu.Lock()
	defer e.mu.Unlock()
	now := time.Now().Unix()
	var left float64 = -1
	for _, it := range e.items {
		it.Left = 0
		if it.State != "working" || it.Duration <= 0 {
			continue
		}
		el := float64(now - it.Started)
		if el >= 30 && it.Progress >= .02 {
			e.rate = it.Progress * it.Duration / el
			it.Left = int64(el * (1 - it.Progress) / it.Progress)
			left = float64(it.Left)
		}
	}
	// copies, because the answer is written out after the lock is let go
	list := make([]shrinkItem, len(e.items))
	for i, it := range e.items {
		list[i] = *it
	}
	out := map[string]any{"items": list, "busy": e.busy, "saved": e.saved}
	if e.rate > 0 {
		var waiting float64
		for _, it := range e.items {
			if it.State == "queued" {
				waiting += it.Duration
			}
		}
		if left >= 0 || waiting > 0 && !anyWorking(e.items) {
			out["listLeft"] = int64(math.Max(left, 0) + waiting/e.rate)
		}
	}
	return out
}

func anyWorking(l []*shrinkItem) bool {
	for _, it := range l {
		if it.State == "working" {
			return true
		}
	}
	return false
}

// input: what ffmpeg reads (a file here, or the server's through Sol Light, see srcfeed.go), until done is
// called. src (nil for a file here) knows why the server's video couldn't be read to its end: ffmpeg doesn't notice.
func (it *shrinkItem) input(ctx context.Context) (in []string, src *feedSource, done func(), err error) {
	if it.srv == nil {
		return []string{"-i", filepath.Join(it.dir, it.Name)}, nil, func() {}, nil
	}
	addr, src, done, err := feed(ctx, it.srv, joinRel(it.srvP, it.Name))
	return []string{"-i", addr}, src, done, err
}

func (e *shrinkEngine) set(it *shrinkItem, f func()) {
	e.mu.Lock()
	f()
	e.mu.Unlock()
}

// add: videos to look at; each is checked and an estimate made, then they wait for Start
func (e *shrinkEngine) add(items []*shrinkItem) {
	e.mu.Lock()
	if len(e.items) == 0 {
		e.saved = 0 // a new list
	}
	for _, it := range items {
		it.ID, it.State = randHex(6), "estimating"
		e.items = append(e.items, it)
	}
	e.mu.Unlock()
	e.kick()
}

// kick: runs whatever is waiting, one video at a time
func (e *shrinkEngine) kick() {
	e.mu.Lock()
	if e.busy {
		e.mu.Unlock()
		return
	}
	e.busy = true
	e.mu.Unlock()
	go func() {
		for {
			e.mu.Lock()
			var next *shrinkItem
			for _, it := range e.items { // estimates first: they're quick and the person is waiting for them
				if it.State == "estimating" {
					next = it
					break
				}
			}
			if next == nil {
				for _, it := range e.items {
					if it.State == "queued" {
						next = it
						break
					}
				}
			}
			if next == nil {
				e.busy, e.cancel, e.cur = false, nil, ""
				e.mu.Unlock()
				return
			}
			ctx, cancel := context.WithCancel(context.Background())
			e.cancel, e.cur = cancel, next.ID
			est := next.State == "estimating"
			e.mu.Unlock()
			if est {
				e.estimate(ctx, next)
			} else {
				e.convert(ctx, next)
			}
			cancel()
		}
	}()
}

func (e *shrinkEngine) estimate(ctx context.Context, it *shrinkItem) {
	fail := func(state, why string) { e.set(it, func() { it.State, it.Why = state, why }) }
	if !ffmpegOK() {
		fail("failed", "ffmpeg isn't installed here")
		return
	}
	in, src, done, err := it.input(ctx)
	if err != nil {
		fail("failed", err.Error())
		return
	}
	defer done()
	p, err := probeAny(ctx, in)
	if err != nil {
		fail("failed", err.Error())
		return
	}
	e.set(it, func() { it.pr, it.Codec, it.Height, it.Duration = p, p.Video, p.Height, p.Duration })
	if it.Size == 0 {
		it.Size = p.Size
	}
	compat := it.Format == "h264" // for playing everywhere: it may come out bigger, and that's fine
	switch {
	case p.Video == it.Format:
		fail("skipped", "it's already "+codecName(p.Video))
		return
	case !compat && (p.Video == "av1" || p.Video == "hevc" && it.Format == "hevc" || p.Video == "vp9" && it.Format == "hevc"):
		fail("skipped", "already in an efficient format ("+codecName(p.Video)+"); it wouldn't get much smaller")
		return
	case p.hdr():
		fail("skipped", "HDR video: left alone so its colours stay right")
		return
	case p.Duration < 30:
		fail("skipped", "too short to be worth it")
		return
	}
	enc := e.encoders()[it.Format]
	if enc == "" {
		fail("failed", "no "+codecName(it.Format)+" encoder in this ffmpeg")
		return
	}
	// three short pieces (beginning, middle, end) give a fair idea of the new size
	var got, secs float64
	for _, at := range []float64{.2, .5, .8} {
		if ctx.Err() != nil {
			fail("stopped", "")
			return
		}
		n := math.Min(10, p.Duration/4)
		f, err := os.CreateTemp("", "sl-est-*.mkv")
		if err != nil {
			fail("failed", "no room for a test piece")
			return
		}
		f.Close()
		args := append([]string{"-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-ss", fmt.Sprintf("%.1f", p.Duration*at)}, in...)
		args = append(args, "-t", fmt.Sprintf("%.1f", n), "-map", "0:V:0", "-an", "-sn")
		args = append(args, encArgs(enc, it.Quality, p.tenBit())...)
		args = append(args, f.Name())
		eo, err := tiedOutput(quiet(exec.CommandContext(ctx, toolPath("ffmpeg"), args...)))
		if err != nil {
			log.Printf("make smaller: test piece of %s: %v %s", it.Name, err, trunc(string(eo), 300))
		}
		st, _ := os.Stat(f.Name())
		os.Remove(f.Name())
		if err != nil || st == nil {
			if ctx.Err() != nil {
				fail("stopped", "")
			} else if why := src.broke(); why != nil {
				fail("failed", why.Error())
			} else {
				fail("failed", "the test piece didn't work")
			}
			return
		}
		got += float64(st.Size())
		secs += n
	}
	newVideo := got / secs * p.Duration
	other := p.AudioBits / 8 * p.Duration
	if other > float64(it.Size)*.9 {
		other = float64(it.Size) * .1
	}
	est := int64(newVideo + other)
	e.set(it, func() {
		it.Est = est
		if est > it.Size*85/100 && it.Format != "h264" {
			it.State, it.Why = "notworth", fmt.Sprintf("it would only be about %d%% smaller", 100-est*100/max(it.Size, 1))
		} else {
			it.State = "estimated"
			if it.auto {
				it.State = "queued"
			}
		}
	})
}

func codecName(c string) string {
	switch c {
	case "hevc":
		return "H.265"
	case "h264":
		return "H.264"
	case "av1":
		return "AV1"
	case "mpeg4":
		return "MPEG-4 (DivX/Xvid)"
	case "mpeg2video":
		return "MPEG-2"
	case "vp9":
		return "VP9"
	}
	return strings.ToUpper(c)
}

var unfinishedName = regexp.MustCompile(`^\.sl-smaller-[0-9a-f]{8}\.(mkv|mp4)$`)

// clearUnfinished removes the hidden half-made copies a crash left in this folder. Only Sol Light's own
// names, and only when nothing has been written to them for a day.
func clearUnfinished(dir string) {
	es, _ := os.ReadDir(dir)
	for _, x := range es {
		if !x.Type().IsRegular() || !unfinishedName.MatchString(x.Name()) {
			continue
		}
		if st, err := x.Info(); err == nil && time.Since(st.ModTime()) > 24*time.Hour {
			os.Remove(filepath.Join(dir, x.Name()))
		}
	}
}

func (e *shrinkEngine) convert(ctx context.Context, it *shrinkItem) {
	fail := func(why string) {
		e.set(it, func() {
			if ctx.Err() != nil {
				it.State, it.Why = "stopped", "stopped; the original wasn't touched"
			} else {
				it.State, it.Why = "failed", why+"; the original wasn't touched"
			}
		})
	}
	in, src, done, err := it.input(ctx)
	if err != nil {
		fail(err.Error())
		return
	}
	defer done()
	p := it.pr
	if p == nil {
		if p, err = probeAny(ctx, in); err != nil {
			fail(err.Error())
			return
		}
		it.pr = p
	}
	enc := e.encoders()[it.Format]
	if enc == "" {
		fail("no encoder")
		return
	}
	ext := shrinkExt(it.Name)
	// where it's made: beside the original (a hidden name until it's checked), or in the app's own folder
	outDir := it.dir
	if it.srv != nil {
		outDir = e.tmp
		os.MkdirAll(outDir, 0o755)
	}
	if free := diskFree(outDir); free > 0 && free < uint64(it.Size) {
		fail("there isn't enough free space for the new copy")
		return
	}
	clearUnfinished(outDir)
	out := filepath.Join(outDir, ".sl-smaller-"+randHex(4)+ext)
	defer os.Remove(out)
	e.set(it, func() {
		it.State, it.Progress, it.Speed, it.Why, it.Started, it.By = "working", 0, "", "", time.Now().Unix(), encLabel(enc)
	})
	log.Printf("make smaller: a video on the %s (%s)", encLabel(enc), enc)
	args := []string{"-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-progress", "pipe:1", "-nostats"}
	if strings.HasSuffix(enc, "_nvenc") || strings.HasSuffix(enc, "_qsv") {
		args = append(args, "-hwaccel", "auto")
	}
	args = append(args, in...)
	args = append(args, "-map", "0:V:0", "-map", "0:a?", "-map", "0:s?", "-map_metadata", "0", "-map_chapters", "0", "-c", "copy")
	if ext == ".mkv" {
		args = append(args, "-map", "0:t?")
		for i, c := range p.SubCodecs {
			if c == "mov_text" {
				args = append(args, "-c:s:"+strconv.Itoa(i), "srt")
			}
		}
	}
	args = append(args, encArgs(enc, it.Quality, p.tenBit())...)
	if ext == ".mp4" {
		if it.Format == "hevc" {
			args = append(args, "-tag:v", "hvc1")
		}
		args = append(args, "-movflags", "+faststart")
	}
	args = append(args, "-max_muxing_queue_size", "4096", out)
	cmd := quiet(exec.CommandContext(ctx, toolPath("ffmpeg"), args...))
	stdout, _ := cmd.StdoutPipe()
	var errBuf strings.Builder
	cmd.Stderr = &limitWriter{w: &errBuf, n: 4000}
	if err := cmd.Start(); err != nil {
		fail("ffmpeg didn't start")
		return
	}
	tie(cmd.Process)
	if src != nil {
		end := make(chan struct{})
		defer close(end)
		go src.report(func() string { e.mu.Lock(); defer e.mu.Unlock(); return it.Speed }, end)
	}
	sc := bufio.NewScanner(stdout)
	for sc.Scan() {
		k, v, _ := strings.Cut(sc.Text(), "=")
		switch k {
		case "out_time_us", "out_time_ms":
			us, _ := strconv.ParseFloat(v, 64)
			if p.Duration > 0 {
				e.set(it, func() { it.Progress = math.Min(1, us/1e6/p.Duration) })
			}
		case "speed":
			e.set(it, func() { it.Speed = strings.TrimSpace(v) })
		}
	}
	err = cmd.Wait()
	if why := src.broke(); why != nil {
		fail(why.Error())
		return
	}
	if err != nil {
		msg := strings.TrimSpace(errBuf.String())
		if i := strings.LastIndex(msg, "\n"); i > 0 {
			msg = msg[i+1:]
		}
		fail("ffmpeg stopped with an error: " + trunc(msg, 200))
		return
	}
	// the check: plays all the way through, as long as before, the same sound and subtitle tracks
	e.set(it, func() { it.State, it.Progress = "checking", 0 })
	np, err := probeAny(ctx, []string{"-i", out})
	if err != nil {
		fail("the new copy couldn't be read")
		return
	}
	if math.Abs(np.Duration-p.Duration) > math.Max(2, p.Duration*.005) {
		fail(fmt.Sprintf("the new copy is %s long instead of %s", fmtDur(np.Duration), fmtDur(p.Duration)))
		return
	}
	if np.Audios != p.Audios || np.Subs != p.Subs {
		fail(fmt.Sprintf("the new copy has %d sound and %d subtitle tracks instead of %d and %d", np.Audios, np.Subs, p.Audios, p.Subs))
		return
	}
	chk := []string{"-hide_banner", "-v", "error", "-xerror", "-nostdin"}
	if strings.HasSuffix(enc, "_nvenc") || strings.HasSuffix(enc, "_qsv") {
		chk = append(chk, "-hwaccel", "auto")
	}
	if _, err := tiedOutput(quiet(exec.CommandContext(ctx, toolPath("ffmpeg"), append(chk, "-i", out, "-map", "0:V:0", "-f", "null", "-")...))); err != nil {
		fail("the new copy didn't play all the way through")
		return
	}
	st, err := os.Stat(out)
	if err != nil {
		fail("the new copy went missing")
		return
	}
	if st.Size() > it.Size*9/10 && it.Format != "h264" {
		e.set(it, func() {
			it.NewSize, it.State = st.Size(), "notworth"
			it.Why = fmt.Sprintf("only %d%% smaller, so it was thrown away; the original wasn't touched", 100-st.Size()*100/max(it.Size, 1))
		})
		return
	}
	// done: the checked copy takes its visible name beside the original
	name := newCopyName(it.Name, it.Format, 1)
	if it.srv == nil {
		for i := 2; ; i++ {
			if _, err := os.Lstat(filepath.Join(it.dir, name)); err != nil {
				break
			}
			name = newCopyName(it.Name, it.Format, i)
		}
		if err := os.Rename(out, filepath.Join(it.dir, name)); err != nil {
			fail("couldn't save the new copy")
			return
		}
	} else {
		e.set(it, func() { it.State, it.Progress = "sending", 0 })
		have, _ := it.srv.names(it.srvP)
		taken := map[string]bool{}
		for _, n := range have {
			taken[strings.ToLower(n)] = true
		}
		for i := 2; taken[strings.ToLower(name)]; i++ {
			name = newCopyName(it.Name, it.Format, i)
		}
		f, err := os.Open(out)
		if err != nil {
			fail("couldn't read the new copy")
			return
		}
		j := &pcJob{Total: st.Size()}
		stopWatch := make(chan struct{})
		go func() { // the progress of sending it, and Stop
			for {
				select {
				case <-stopWatch:
					return
				case <-time.After(500 * time.Millisecond):
				}
				pcJobs.Lock()
				b := j.Bytes
				if ctx.Err() != nil {
					j.cancel = true
				}
				pcJobs.Unlock()
				e.set(it, func() { it.Progress = float64(b) / float64(max(st.Size(), 1)) })
			}
		}()
		q := url.Values{"path": {it.srvP}, "name": {name}, "size": {strconv.FormatInt(st.Size(), 10)}}
		resp, err := it.srv.req("POST", "put", q, &countReader{r: f, j: j}, st.Size())
		close(stopWatch)
		f.Close()
		if err != nil {
			fail("couldn't send the new copy to the server: " + err.Error())
			return
		}
		resp.Body.Close()
	}
	e.set(it, func() { it.State, it.NewSize, it.NewName, it.Progress, it.Why = "ready", st.Size(), name, 1, "" })
}

// drop: one video off the list (a new slice, so nothing that's going through the old one is disturbed)
func (e *shrinkEngine) drop(it *shrinkItem) {
	keep := make([]*shrinkItem, 0, len(e.items))
	for _, x := range e.items {
		if x != it {
			keep = append(keep, x)
		}
	}
	e.items = keep
}

// look: how big a file in the video's folder is now, or -1 when it isn't there
func (it *shrinkItem) look(name string) (int64, error) {
	if it.srv == nil {
		st, err := os.Stat(filepath.Join(it.dir, name))
		if os.IsNotExist(err) {
			return -1, nil
		} else if err != nil {
			return 0, err
		}
		return st.Size(), nil
	}
	es, err := it.srv.list(it.srvP)
	if err != nil {
		return 0, err
	}
	for _, x := range es {
		if x.Name == name {
			return x.Size, nil
		}
	}
	return -1, nil
}

// decide: what happens with a finished video. use: the original goes and the new copy takes its name.
// Once it's done the video leaves the list; if it didn't work, it stays there with its choices.
// People also rename and delete these files by hand, so a name can stand for another file by now (even
// the new copy, renamed to the original's name). Both are looked at first, and only the files that were
// worked with are ever touched. gone: the new copy isn't there any more, so it only left the list.
func (e *shrinkEngine) decide(id, choice string) (gone bool, err error) {
	e.mu.Lock()
	it := e.find(id)
	if it == nil || it.State != "ready" || it.deciding {
		e.mu.Unlock()
		return false, errors.New("That one isn't waiting for a choice.")
	}
	it.deciding = true
	e.mu.Unlock()
	defer e.set(it, func() { it.deciding = false })
	if n, err := it.look(it.NewName); err != nil {
		return false, fmt.Errorf("couldn't look at the new copy: %v", err)
	} else if n != it.NewSize {
		e.set(it, func() { e.drop(it) })
		return true, nil
	}
	base := strings.TrimSuffix(it.Name, filepath.Ext(it.Name))
	final := base + shrinkExt(it.Name)
	switch choice {
	case "use":
		orig, err := it.look(it.Name)
		if err != nil {
			return false, fmt.Errorf("couldn't look at the original: %v", err)
		}
		if orig >= 0 && orig != it.Size {
			return false, fmt.Errorf("%s isn't the file it was when this started, so nothing was deleted. Take it off the list with ✕, or choose Keep both.", it.Name)
		}
		if it.srv == nil {
			nw := filepath.Join(it.dir, it.NewName)
			if err := os.Remove(filepath.Join(it.dir, it.Name)); err != nil && !os.IsNotExist(err) {
				return false, fmt.Errorf("couldn't delete the original: %v", err)
			}
			if _, err := os.Lstat(filepath.Join(it.dir, final)); err == nil {
				final = it.NewName // a different file already has that name: the new copy keeps its own
			}
			if err := os.Rename(nw, filepath.Join(it.dir, final)); err != nil {
				final = it.NewName
			}
		} else {
			if orig >= 0 {
				if err := it.srv.op(map[string]any{"action": "delete", "forever": true, "path": it.srvP, "names": []string{it.Name}}); err != nil {
					return false, fmt.Errorf("couldn't delete the original: %v", err)
				}
			}
			if have, _ := it.srv.names(it.srvP); containsFold(have, final) {
				final = it.NewName
			}
			if final != it.NewName {
				it.srv.op(map[string]any{"action": "rename", "path": it.srvP, "names": []string{it.NewName}, "name": final})
			}
		}
		e.set(it, func() {
			it.State, it.NewName = "done", final
			e.saved += it.Size - it.NewSize
			e.drop(it)
		})
	case "keep":
		e.set(it, func() { it.State = "kept"; e.drop(it) })
	case "discard":
		if it.srv == nil {
			os.Remove(filepath.Join(it.dir, it.NewName))
		} else if err := it.srv.op(map[string]any{"action": "delete", "forever": true, "path": it.srvP, "names": []string{it.NewName}}); err != nil {
			return false, err
		}
		e.set(it, func() { it.State = "discarded"; e.drop(it) })
	default:
		return false, errors.New("Bad choice")
	}
	return false, nil
}

func containsFold(list []string, s string) bool {
	for _, x := range list {
		if strings.EqualFold(x, s) {
			return true
		}
	}
	return false
}

func fmtDur(s float64) string {
	d := time.Duration(s) * time.Second
	return fmt.Sprintf("%d:%02d:%02d", int(d.Hours()), int(d.Minutes())%60, int(d.Seconds())%60)
}

type limitWriter struct {
	w io.Writer
	n int
}

func (l *limitWriter) Write(p []byte) (int, error) {
	if l.n > 0 {
		k := min(len(p), l.n)
		l.w.Write(p[:k])
		l.n -= k
	}
	return len(p), nil
}

// ---------------------------------------------------------------- HTTP (the same for the server and the app)

type shrinkReq struct {
	Action  string   `json:"action"`
	Root    int      `json:"root"`
	Path    string   `json:"path"`
	Names   []string `json:"names"`
	Format  string   `json:"format"`
	Quality string   `json:"quality"`
	IDs     []string `json:"ids"`
	Choice  string   `json:"choice"`
	// the desktop app working on the server's files
	Remote  bool   `json:"remote"`
	Hub     string `json:"hub"`
	Session string `json:"session"`
}

func (e *shrinkEngine) serve(w http.ResponseWriter, r *http.Request, roots []fileRoot, where string) {
	if r.Method == "GET" {
		encs := e.encoders() // first: it can take a while, and the list should be as it is now
		out := e.state()
		for i, list := 0, out["items"].([]shrinkItem); i < len(list); i++ {
			if it := &list[i]; it.State == "ready" && it.srv == nil && !it.deciding {
				n, err := it.look(it.NewName)
				it.Gone = err == nil && n != it.NewSize
			}
		}
		out["ffmpeg"] = ffmpegOK()
		out["encoders"] = encs
		out["where"] = where
		out["worker"] = encLabel(encs["hevc"])
		labels := map[string]string{}
		for f, e := range encs {
			labels[f] = encLabel(e)
		}
		out["labels"] = labels
		if strings.HasSuffix(encs["hevc"], "_nvenc") {
			if g := gpuName(); g != "" {
				out["worker"] = g
			}
		} else if g := gpuName(); g != "" && encs["hevc"] != "" {
			e.mu.Lock()
			why := e.encWhy
			e.mu.Unlock()
			out["gpu"], out["gpuWhy"] = g, "ffmpeg couldn't start it"
			if strings.Contains(strings.ToLower(why), "driver") {
				out["gpuWhy"] = "its driver is too old for this ffmpeg"
			}
		}
		out["os"] = runtime.GOOS
		jsonOut(w, 200, out)
		return
	}
	var b shrinkReq
	if readJSON(r, 1<<20, &b) != nil {
		fail(w, 400, "Bad request")
		return
	}
	switch b.Action {
	case "add":
		if !ffmpegOK() {
			fail(w, 400, "ffmpeg isn't installed here.")
			return
		}
		if b.Format != "av1" && b.Format != "h264" {
			b.Format = "hevc"
		}
		var items []*shrinkItem
		for _, n := range b.Names {
			if !okName(n) {
				fail(w, 400, "Bad name")
				return
			}
			it := &shrinkItem{Name: n, Format: b.Format, Quality: b.Quality, Where: b.Path}
			if b.Remote {
				u, err := url.Parse(b.Hub)
				if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
					fail(w, 400, "Bad server address")
					return
				}
				it.Remote, it.srv, it.srvP = true, &srvFiles{hub: strings.TrimRight(b.Hub, "/"), session: b.Session, root: b.Root}, b.Path
				if es, err := it.srv.list(b.Path); err == nil {
					for _, x := range es {
						if x.Name == n {
							it.Size = x.Size
						}
					}
				}
			} else {
				dir, _, err := fmPathIn(roots, b.Root, b.Path, true)
				if err != nil {
					fail(w, 404, err.Error())
					return
				}
				st, err := os.Stat(filepath.Join(dir, n))
				if err != nil || st.IsDir() {
					fail(w, 404, n+" isn't a video file here.")
					return
				}
				it.dir, it.Size = dir, st.Size()
			}
			items = append(items, it)
		}
		e.add(items)
	case "start": // the estimated ones (or those picked) wait in line to be made
		e.mu.Lock()
		for _, it := range e.items {
			picked := contains(b.IDs, it.ID)
			if len(b.IDs) == 0 && it.State == "estimated" || picked && (it.State == "estimated" || it.State == "notworth" && it.NewSize == 0) {
				it.State, it.Why = "queued", ""
			} else if it.State == "estimating" && (len(b.IDs) == 0 || picked) {
				it.auto = true
			}
		}
		e.mu.Unlock()
		e.kick()
	case "stop": // the one being worked on now (it's thrown away), and the ones waiting
		e.mu.Lock()
		for _, it := range e.items {
			if it.State == "queued" || it.State == "estimating" {
				it.State, it.Why = "stopped", "not started"
			}
		}
		if e.cancel != nil {
			e.cancel()
		}
		e.mu.Unlock()
	case "decide":
		var first error
		gone, bad := 0, 0
		for _, id := range b.IDs { // one that can't be done doesn't hold up the others
			g, err := e.decide(id, b.Choice)
			if err != nil {
				if bad++; first == nil {
					first = err
				}
			} else if g {
				gone++
			}
		}
		if first != nil {
			msg := first.Error()
			if bad > 1 {
				msg += fmt.Sprintf(" (and %d more didn't work)", bad-1)
			}
			fail(w, 409, msg)
			return
		}
		out := e.state()
		out["gone"] = gone
		jsonOut(w, 200, out)
		return
	case "remove": // off the list, whatever became of it; no file is touched
		e.mu.Lock()
		for _, id := range b.IDs {
			it := e.find(id)
			if it == nil {
				continue
			}
			if it.ID == e.cur || it.deciding {
				e.mu.Unlock()
				fail(w, 409, "That one is being worked on right now. Press Stop first.")
				return
			}
			e.drop(it)
		}
		e.mu.Unlock()
	case "clear": // the finished ones off the list (a video still waiting for a choice stays, if its new copy does)
		gone := map[string]bool{}
		for _, it := range e.state()["items"].([]shrinkItem) {
			if it.State == "ready" {
				n, err := it.look(it.NewName)
				gone[it.ID] = err == nil && n != it.NewSize
			}
		}
		e.mu.Lock()
		keep := make([]*shrinkItem, 0, len(e.items))
		for _, it := range e.items {
			switch it.State {
			case "estimating", "queued", "working", "checking", "sending", "ready", "estimated":
				if !gone[it.ID] || it.deciding {
					keep = append(keep, it)
				}
			}
		}
		e.items, e.saved = keep, 0
		e.mu.Unlock()
	default:
		fail(w, 400, "Bad request")
		return
	}
	jsonOut(w, 200, e.state())
}

// ---------------------------------------------------------------- ffmpeg for the Windows app

var ffmpegZip = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip"

var ffGet = struct {
	sync.Mutex
	busy        bool
	err         string
	done, total int64
}{}

// getFFmpeg downloads ffmpeg (a free program, GPL licence, built by BtbN on GitHub) into the app's
// data folder. Sol Light doesn't come with it; it's fetched only when the person asks.
func getFFmpeg(dir string) {
	ffGet.Lock()
	if ffGet.busy {
		ffGet.Unlock()
		return
	}
	ffGet.busy, ffGet.err, ffGet.done, ffGet.total = true, "", 0, 0
	ffGet.Unlock()
	err := func() error {
		resp, err := (&http.Client{Timeout: time.Hour}).Get(ffmpegZip)
		if err != nil {
			return errors.New("couldn't reach GitHub")
		}
		defer resp.Body.Close()
		if resp.StatusCode != 200 {
			return errors.New("GitHub answered " + resp.Status)
		}
		ffGet.Lock()
		ffGet.total = resp.ContentLength
		ffGet.Unlock()
		tmp, err := os.CreateTemp(dir, ".ffmpeg-*.zip")
		if err != nil {
			return err
		}
		defer os.Remove(tmp.Name())
		_, err = io.Copy(tmp, io.TeeReader(resp.Body, progressWriter(func(n int) { ffGet.Lock(); ffGet.done += int64(n); ffGet.Unlock() })))
		tmp.Close()
		if err != nil {
			return errors.New("the download was cut off")
		}
		zr, err := zip.OpenReader(tmp.Name())
		if err != nil {
			return errors.New("the download wasn't a zip")
		}
		defer zr.Close()
		bin := filepath.Join(dir, "ffmpeg", "bin")
		os.MkdirAll(bin, 0o755)
		got := 0
		for _, f := range zr.File {
			base := path.Base(f.Name)
			if base != "ffmpeg.exe" && base != "ffprobe.exe" {
				continue
			}
			rc, err := f.Open()
			if err != nil {
				return err
			}
			// under another name until it's whole, or the app would take a half-written one for ready
			part := filepath.Join(bin, base+".part")
			out, err := os.Create(part)
			if err == nil {
				_, err = io.Copy(out, rc)
				if cerr := out.Close(); err == nil {
					err = cerr
				}
				if err == nil {
					err = os.Rename(part, filepath.Join(bin, base))
				}
			}
			rc.Close()
			if err != nil {
				return err
			}
			got++
		}
		if got < 2 {
			return errors.New("ffmpeg wasn't in the download")
		}
		return nil
	}()
	deskShrink.mu.Lock()
	deskShrink.encs = nil // before it says it's done: the page asks again at once
	deskShrink.mu.Unlock()
	ffGet.Lock()
	ffGet.busy = false
	if err != nil {
		ffGet.err = err.Error()
	}
	ffGet.Unlock()
}

type progressWriter func(int)

func (p progressWriter) Write(b []byte) (int, error) { p(len(b)); return len(b), nil }
