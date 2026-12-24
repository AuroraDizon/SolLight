package main

/* Natural voices for reading aloud, made on the server, so every phone and PC gets the same good
   voices. They come from Piper (MIT licence), a small, fast speech program that runs on an
   ordinary processor, and its free voices. Nothing is part of Sol Light itself: an admin chooses
   voices in Admin › Server › Natural voices, and the server downloads Piper (from its GitHub
   releases) and each voice (from the sherpa-onnx releases on GitHub, which repackage Piper's
   voices) into <data>/voices. Only voices whose licence allows any use are offered. The book's
   text stays on this server: nothing is sent anywhere else to make the speech.

   GET  /hub/voices                         the installed voices (admins also get the list to pick from)
   POST /hub/voices {install|remove: id}    admins
   GET  /hub/media/tts?voice=&rate=&text=   one piece of text as a WAV file */

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/bzip2"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

type voiceInfo struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Accent  string `json:"accent"`
	Voice   string `json:"voice"` // woman / man
	License string `json:"license"`
	MB      int    `json:"mb"`              // about how much is downloaded
	Model   string `json:"model,omitempty"` // a voice from a model with many speakers: the model's name
	Speaker int    `json:"-"`               // and which speaker (models with one speaker: 0)
	Where   string `json:"where,omitempty"` // the speaker's home town or region
}

func (v *voiceInfo) model() string {
	if v.Model != "" {
		return v.Model
	}
	return v.ID
}

// voices whose licence lets anyone use them for anything (public domain, CC0, CMU, CC BY, CC BY-SA)
var voiceCatalog = func() []voiceInfo {
	l := []voiceInfo{
		{ID: "en_US-ljspeech-high", Name: "Linda", Accent: "American", Voice: "woman", License: "public domain", MB: 116},
		{ID: "en_US-kristin-medium", Name: "Kristin", Accent: "American", Voice: "woman", License: "public domain", MB: 67},
		{ID: "en_US-norman-medium", Name: "Norman", Accent: "American", Voice: "man", License: "public domain", MB: 67},
		{ID: "en_US-john-medium", Name: "John", Accent: "American", Voice: "man", License: "public domain", MB: 67},
		{ID: "en_US-joe-medium", Name: "Joe", Accent: "American", Voice: "man", License: "CC0", MB: 67},
		{ID: "en_US-bryce-medium", Name: "Bryce", Accent: "American", Voice: "man", License: "public domain", MB: 67},
		{ID: "en_GB-cori-high", Name: "Cori", Accent: "British", Voice: "woman", License: "public domain", MB: 116},
		{ID: "en_GB-alba-medium", Name: "Alba", Accent: "Scottish", Voice: "woman", License: "CC BY 4.0", MB: 67},
		{ID: "en_GB-northern_english_male-medium", Name: "Jack", Accent: "British", Voice: "man", License: "CC BY-SA 4.0", MB: 67, Where: "Northern England"},
	}
	// speakers of the CMU Arctic set (CMU licence: any use) and of VCTK (Edinburgh, CC BY 4.0).
	// The speaker numbers are the model's own (speaker_id_map in its .onnx.json).
	arctic := func(id string, n int, name, accent, voice, where string) {
		l = append(l, voiceInfo{ID: "en_US-arctic-medium-" + id, Name: name, Accent: accent, Voice: voice, License: "CMU licence (any use)", MB: 80, Model: "en_US-arctic-medium", Speaker: n, Where: where})
	}
	vctk := func(id string, n int, name, accent, voice, where string) {
		l = append(l, voiceInfo{ID: "en_GB-vctk-medium-" + id, Name: name, Accent: accent, Voice: voice, License: "CC BY 4.0", MB: 80, Model: "en_GB-vctk-medium", Speaker: n, Where: where})
	}
	arctic("bdl", 7, "Ben", "American", "man", "")
	arctic("rms", 1, "Robert", "American", "man", "")
	arctic("awb", 0, "Alasdair", "Scottish", "man", "")
	vctk("p226", 95, "Oliver", "British", "man", "Surrey")
	vctk("p232", 60, "Harry", "British", "man", "Southern England")
	vctk("p243", 81, "George", "British", "man", "London")
	vctk("p254", 76, "Edward", "British", "man", "Surrey")
	vctk("p258", 57, "James", "British", "man", "Southern England")
	vctk("p273", 19, "William", "British", "man", "Suffolk")
	vctk("p270", 12, "Arthur", "British", "man", "Yorkshire")
	vctk("p286", 9, "Tom", "British", "man", "Newcastle")
	vctk("p237", 102, "Callum", "Scottish", "man", "Fife")
	vctk("p252", 79, "Angus", "Scottish", "man", "Edinburgh")
	vctk("p245", 97, "Liam", "Irish", "man", "Dublin")
	vctk("p292", 61, "Conor", "Irish", "man", "Belfast")
	vctk("p225", 107, "Emily", "British", "woman", "Southern England")
	vctk("p228", 90, "Charlotte", "British", "woman", "Southern England")
	vctk("p276", 11, "Sophie", "British", "woman", "Oxford")
	vctk("p267", 54, "Grace", "British", "woman", "Yorkshire")
	vctk("p262", 80, "Isla", "Scottish", "woman", "Edinburgh")
	vctk("p288", 58, "Aoife", "Irish", "woman", "Dublin")
	return l
}()

const piperRelease = "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/"

var voiceState = struct {
	sync.Mutex
	busy string // what's downloading now, for the admin page
	err  string
}{}

var ttsSlots = make(chan struct{}, 2) // at most two voices speaking at once on the server

func (h *Hub) voiceDir() string { return filepath.Join(h.dir, "voices") }

func (h *Hub) piperExe() string {
	n := "piper"
	if runtime.GOOS == "windows" {
		n = "piper.exe"
	}
	return filepath.Join(h.voiceDir(), "piper", n)
}

func (h *Hub) voiceModel(v *voiceInfo) string {
	m := v.model()
	return filepath.Join(h.voiceDir(), m, m+".onnx")
}

// a speaker of a many-speaker model is "added" by a small mark beside the shared model
func (h *Hub) voiceMark(v *voiceInfo) string {
	return filepath.Join(h.voiceDir(), v.model(), "added-"+v.ID)
}

func (h *Hub) voiceAdded(v *voiceInfo) bool {
	if !fileExists(h.voiceModel(v)) {
		return false
	}
	return v.Model == "" || fileExists(h.voiceMark(v))
}

func voiceByID(id string) *voiceInfo {
	for i := range voiceCatalog {
		if voiceCatalog[i].ID == id {
			return &voiceCatalog[i]
		}
	}
	return nil
}

func (h *Hub) installedVoices() []voiceInfo {
	out := []voiceInfo{}
	if _, err := os.Stat(h.piperExe()); err != nil {
		return out
	}
	for _, v := range voiceCatalog {
		if h.voiceAdded(&v) {
			out = append(out, v)
		}
	}
	return out
}

func (h *Hub) voices(w http.ResponseWriter, r *http.Request, u *User) {
	if u == nil {
		fail(w, 403, "Sign in to this server first.")
		return
	}
	if r.Method == "POST" {
		if !u.is("admin") {
			fail(w, 403, "Only the server's admins can add voices.")
			return
		}
		var b struct{ Install, Remove string }
		if readJSON(r, 4096, &b) != nil {
			fail(w, 400, "Bad request")
			return
		}
		if b.Remove != "" {
			v := voiceByID(b.Remove)
			if v == nil {
				fail(w, 404, "No such voice.")
				return
			}
			if v.Model == "" {
				os.RemoveAll(filepath.Join(h.voiceDir(), v.ID))
			} else {
				os.Remove(h.voiceMark(v))
				left := false // the shared model goes once none of its speakers are wanted
				for i := range voiceCatalog {
					if voiceCatalog[i].Model == v.Model && fileExists(h.voiceMark(&voiceCatalog[i])) {
						left = true
					}
				}
				if !left {
					os.RemoveAll(filepath.Join(h.voiceDir(), v.Model))
				}
			}
		} else if v := voiceByID(b.Install); v != nil {
			voiceState.Lock()
			if voiceState.busy != "" {
				voiceState.Unlock()
				fail(w, 409, "Another voice is still downloading.")
				return
			}
			voiceState.busy, voiceState.err = v.Name, ""
			voiceState.Unlock()
			go func() {
				err := h.installVoice(v)
				voiceState.Lock()
				voiceState.busy = ""
				if err != nil {
					voiceState.err = v.Name + ": " + err.Error()
				}
				voiceState.Unlock()
			}()
		} else {
			fail(w, 404, "No such voice.")
			return
		}
	}
	voiceState.Lock()
	busy, verr := voiceState.busy, voiceState.err
	voiceState.Unlock()
	out := map[string]any{"voices": h.installedVoices()}
	if u.is("admin") {
		out["catalog"], out["busy"], out["error"] = voiceCatalog, busy, verr
		out["engine"] = fileExists(h.piperExe())
		here := map[string]bool{} // models already downloaded: their other speakers add at once
		for i := range voiceCatalog {
			if m := voiceCatalog[i].model(); fileExists(h.voiceModel(&voiceCatalog[i])) {
				here[m] = true
			}
		}
		out["models"] = here
	}
	jsonOut(w, 200, out)
}

func fileExists(p string) bool { _, err := os.Stat(p); return err == nil }

var dlClient = &http.Client{Timeout: 30 * time.Minute}

func download(url string) (io.ReadCloser, error) {
	resp, err := dlClient.Get(url)
	if err != nil {
		return nil, fmt.Errorf("couldn't download it (%v)", err)
	}
	if resp.StatusCode != 200 {
		resp.Body.Close()
		return nil, fmt.Errorf("the download answered %d", resp.StatusCode)
	}
	return resp.Body, nil
}

// installVoice: Piper first (once), then the voice
func (h *Hub) installVoice(v *voiceInfo) error {
	if err := os.MkdirAll(h.voiceDir(), 0o755); err != nil {
		return errors.New("the server can't write in its data folder")
	}
	if !fileExists(h.piperExe()) {
		if err := h.installPiper(); err != nil {
			return err
		}
	}
	if fileExists(h.voiceModel(v)) { // another speaker of the same model is already here
		if v.Model != "" {
			return os.WriteFile(h.voiceMark(v), nil, 0o644)
		}
		return nil
	}
	m := v.model()
	body, err := download("https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-" + m + ".tar.bz2")
	if err != nil {
		return err
	}
	defer body.Close()
	tmp := filepath.Join(h.voiceDir(), "."+m+".part")
	os.RemoveAll(tmp)
	os.MkdirAll(tmp, 0o755)
	tr := tar.NewReader(bzip2.NewReader(body))
	got := 0
	for {
		hd, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			os.RemoveAll(tmp)
			return errors.New("the download was cut off")
		}
		base := filepath.Base(hd.Name)
		if hd.Typeflag != tar.TypeReg || !(strings.HasSuffix(base, ".onnx") || strings.HasSuffix(base, ".onnx.json") || base == "MODEL_CARD") {
			continue // its own copy of espeak-ng-data isn't needed: Piper brings one
		}
		name := base
		if strings.HasSuffix(base, ".onnx") {
			name = m + ".onnx"
		} else if strings.HasSuffix(base, ".onnx.json") {
			name = m + ".onnx.json"
		}
		f, err := os.Create(filepath.Join(tmp, name))
		if err != nil {
			os.RemoveAll(tmp)
			return errors.New("the server can't write in its data folder")
		}
		_, err = io.Copy(f, tr)
		f.Close()
		if err != nil {
			os.RemoveAll(tmp)
			return errors.New("the download was cut off")
		}
		if strings.HasSuffix(name, ".onnx") {
			lowerIR(filepath.Join(tmp, name))
			got++
		}
	}
	if got == 0 {
		os.RemoveAll(tmp)
		return errors.New("the voice wasn't in the download")
	}
	if v.Model != "" {
		os.WriteFile(filepath.Join(tmp, "added-"+v.ID), nil, 0o644)
	}
	dst := filepath.Join(h.voiceDir(), m)
	os.RemoveAll(dst)
	return os.Rename(tmp, dst)
}

// lowerIR: the repackaged voices are marked ONNX IR version 9; the Piper release reads up to 8 and
// the voices need nothing newer, so the mark (the file's first field) is put back to 8.
func lowerIR(p string) {
	f, err := os.OpenFile(p, os.O_RDWR, 0)
	if err != nil {
		return
	}
	defer f.Close()
	b := make([]byte, 2)
	if _, err := f.ReadAt(b, 0); err == nil && b[0] == 0x08 && b[1] > 8 && b[1] < 0x80 {
		f.WriteAt([]byte{8}, 1)
	}
}

func (h *Hub) installPiper() error {
	asset := ""
	switch runtime.GOOS + "/" + runtime.GOARCH {
	case "linux/amd64":
		asset = "piper_linux_x86_64.tar.gz"
	case "linux/arm64":
		asset = "piper_linux_aarch64.tar.gz"
	case "linux/arm":
		asset = "piper_linux_armv7l.tar.gz"
	case "windows/amd64":
		asset = "piper_windows_amd64.zip"
	case "darwin/amd64":
		asset = "piper_macos_x64.tar.gz"
	case "darwin/arm64":
		asset = "piper_macos_aarch64.tar.gz"
	default:
		return errors.New("Piper isn't made for this kind of computer")
	}
	body, err := download(piperRelease + asset)
	if err != nil {
		return err
	}
	data, err := io.ReadAll(io.LimitReader(body, 200<<20))
	body.Close()
	if err != nil {
		return errors.New("the download was cut off")
	}
	tmp := filepath.Join(h.voiceDir(), ".piper.part")
	os.RemoveAll(tmp)
	put := func(name string, mode os.FileMode, r io.Reader) error {
		name = filepath.FromSlash(strings.TrimPrefix(name, "piper/"))
		if name == "" || strings.Contains(name, "..") {
			return nil
		}
		p := filepath.Join(tmp, name)
		os.MkdirAll(filepath.Dir(p), 0o755)
		f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode|0o600)
		if err != nil {
			return err
		}
		defer f.Close()
		_, err = io.Copy(f, r)
		return err
	}
	if strings.HasSuffix(asset, ".zip") {
		zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			return errors.New("the download was damaged")
		}
		for _, zf := range zr.File {
			if zf.FileInfo().IsDir() {
				continue
			}
			rc, err := zf.Open()
			if err != nil {
				return errors.New("the download was damaged")
			}
			err = put(zf.Name, 0o755, rc)
			rc.Close()
			if err != nil {
				return errors.New("the server can't write in its data folder")
			}
		}
	} else {
		gz, err := gzip.NewReader(bytes.NewReader(data))
		if err != nil {
			return errors.New("the download was damaged")
		}
		tr := tar.NewReader(gz)
		links := [][2]string{}
		for {
			hd, err := tr.Next()
			if err == io.EOF {
				break
			}
			if err != nil {
				return errors.New("the download was damaged")
			}
			switch hd.Typeflag {
			case tar.TypeReg:
				if err := put(hd.Name, os.FileMode(hd.Mode)&0o755, tr); err != nil {
					return errors.New("the server can't write in its data folder")
				}
			case tar.TypeSymlink:
				links = append(links, [2]string{hd.Name, hd.Linkname})
			}
		}
		for _, l := range links { // libespeak-ng.so.1 -> libespeak-ng.so.1.52.0.1 and so on
			n := filepath.FromSlash(strings.TrimPrefix(l[0], "piper/"))
			if strings.Contains(n, "..") || strings.Contains(l[1], "/") {
				continue
			}
			os.Symlink(l[1], filepath.Join(tmp, n))
		}
	}
	dst := filepath.Join(h.voiceDir(), "piper")
	os.RemoveAll(dst)
	if err := os.Rename(tmp, dst); err != nil {
		return errors.New("the server can't write in its data folder")
	}
	if !fileExists(h.piperExe()) {
		return errors.New("Piper wasn't in the download")
	}
	return nil
}

// a small store of what was said lately: a sentence asked for again (going back, two people
// reading together) comes straight back
var ttsCache = struct {
	sync.Mutex
	m    map[string][]byte
	keys []string
}{m: map[string][]byte{}}

func (h *Hub) ttsSpeak(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	v := voiceByID(q.Get("voice"))
	text := strings.TrimSpace(q.Get("text"))
	if v == nil || !h.voiceAdded(v) || !fileExists(h.piperExe()) {
		fail(w, 404, "That voice isn't on the server.")
		return
	}
	if text == "" || len(text) > 2000 {
		fail(w, 400, "Nothing to say.")
		return
	}
	rate, _ := strconv.ParseFloat(q.Get("rate"), 64)
	if rate < 0.5 || rate > 3 {
		rate = 1
	}
	sum := sha256.Sum256([]byte(v.ID + "|" + strconv.FormatFloat(rate, 'f', 2, 64) + "|" + text))
	key := hex.EncodeToString(sum[:])
	ttsCache.Lock()
	b, ok := ttsCache.m[key]
	ttsCache.Unlock()
	if !ok {
		select {
		case ttsSlots <- struct{}{}:
		case <-r.Context().Done():
			return
		}
		pcm, rateHz, err := h.piperSay(r.Context(), v, text, rate)
		<-ttsSlots
		if err != nil {
			fail(w, 500, "The voice couldn't say that.")
			return
		}
		b = wavOf(pcm, rateHz)
		ttsCache.Lock()
		ttsCache.m[key] = b
		ttsCache.keys = append(ttsCache.keys, key)
		for len(ttsCache.keys) > 60 {
			delete(ttsCache.m, ttsCache.keys[0])
			ttsCache.keys = ttsCache.keys[1:]
		}
		ttsCache.Unlock()
	}
	w.Header().Set("Content-Type", "audio/wav")
	w.Header().Set("Cache-Control", "private, max-age=86400")
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(b))
}

func (h *Hub) piperSay(ctx context.Context, v *voiceInfo, text string, rate float64) ([]byte, int, error) {
	hz := 22050
	if b, err := os.ReadFile(h.voiceModel(v) + ".json"); err == nil {
		var c struct {
			Audio struct {
				SampleRate int `json:"sample_rate"`
			} `json:"audio"`
		}
		if json.Unmarshal(b, &c) == nil && c.Audio.SampleRate > 0 {
			hz = c.Audio.SampleRate
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	dir := filepath.Dir(h.piperExe())
	args := []string{"--model", h.voiceModel(v), "--output_raw",
		"--length_scale", strconv.FormatFloat(1/rate, 'f', 3, 64), "--espeak_data", filepath.Join(dir, "espeak-ng-data")}
	if v.Model != "" {
		args = append(args, "--speaker", strconv.Itoa(v.Speaker))
	}
	cmd := exec.CommandContext(ctx, h.piperExe(), args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "LD_LIBRARY_PATH="+dir)
	cmd.Stdin = strings.NewReader(strings.ReplaceAll(text, "\n", " ") + "\n")
	var out bytes.Buffer
	cmd.Stdout = &out
	if err := cmd.Run(); err != nil || out.Len() == 0 {
		return nil, 0, errors.New("piper failed")
	}
	return out.Bytes(), hz, nil
}

func wavOf(pcm []byte, hz int) []byte {
	var b bytes.Buffer
	b.WriteString("RIFF")
	binary.Write(&b, binary.LittleEndian, uint32(36+len(pcm)))
	b.WriteString("WAVEfmt ")
	binary.Write(&b, binary.LittleEndian, uint32(16))
	binary.Write(&b, binary.LittleEndian, uint16(1)) // PCM
	binary.Write(&b, binary.LittleEndian, uint16(1)) // mono
	binary.Write(&b, binary.LittleEndian, uint32(hz))
	binary.Write(&b, binary.LittleEndian, uint32(hz*2))
	binary.Write(&b, binary.LittleEndian, uint16(2))
	binary.Write(&b, binary.LittleEndian, uint16(16))
	b.WriteString("data")
	binary.Write(&b, binary.LittleEndian, uint32(len(pcm)))
	b.Write(pcm)
	return b.Bytes()
}
