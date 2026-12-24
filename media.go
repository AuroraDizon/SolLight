package main

// Media: the hub can share folders of videos and music from the server, read-only, to people who
// are in one of its rooms. Files are played as they are (no converting), so the formats a browser
// can play work best: mp4/m4v/webm video, mp3/m4a/ogg/flac audio.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"mime"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type mediaLib struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"` // video | music | comics | books | photos
	// Upload: people with the right server key may add files here; CanUp: the asker may
	Upload  bool     `json:"-"`
	CanUp   bool     `json:"upload,omitempty"`
	From    string   `json:"from,omitempty"`    // a friend's library: whose
	Banner  bool     `json:"banner,omitempty"`  // has a banner picture (banner.go)
	Collage []string `json:"collage,omitempty"` // else: covers of folders inside
	root    string
}

type libFlag []string

func (l *libFlag) String() string     { return strings.Join(*l, ", ") }
func (l *libFlag) Set(v string) error { *l = append(*l, v); return nil }

// parseLibs turns "TV Shows=/srv/media/TV Shows" into libraries.
func parseLibs(video, music, comics, books, upMusic []string) ([]*mediaLib, error) {
	var out []*mediaLib
	add := func(spec, kind string) error {
		name, dir, ok := strings.Cut(spec, "=")
		if !ok {
			dir = spec
			name = filepath.Base(spec)
		}
		name, dir = strings.TrimSpace(name), strings.TrimSpace(dir)
		abs, err := filepath.Abs(dir)
		if err != nil {
			return err
		}
		if st, err := os.Stat(abs); err != nil || !st.IsDir() {
			return errors.New("can't open the folder " + abs + " (does it exist, and may the hub's user read it?)")
		}
		out = append(out, &mediaLib{ID: string(rune('a' + len(out))), Name: name, Kind: kind, root: abs})
		return nil
	}
	// a folder that can't be opened is skipped (and logged) so chat and calls keep working
	for _, v := range video {
		if err := add(v, "video"); err != nil {
			log.Printf("hub: skipping a video folder: %v", err)
		}
	}
	for _, m := range music {
		if err := add(m, "music"); err != nil {
			log.Printf("hub: skipping a music folder: %v", err)
		}
	}
	for _, c := range comics {
		if err := add(c, "comics"); err != nil {
			log.Printf("hub: skipping a comics folder: %v", err)
		}
	}
	for _, b := range books {
		if err := add(b, "books"); err != nil {
			log.Printf("hub: skipping a books folder: %v", err)
		}
	}
	for _, l := range out { // the owner, and keys allowed to, can add to any of these
		l.Upload = true
	}
	// newer kinds go after the older ones, so the older libraries keep their ids
	// (watch and reading history remember libraries by id)
	for _, m := range upMusic {
		if err := add(m, "music"); err != nil {
			log.Printf("hub: skipping a music folder: %v", err)
		} else {
			out[len(out)-1].Upload = true
		}
	}
	return out, nil
}

var (
	videoExt = map[string]string{".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".ogv": "video/ogg", ".mov": "video/quicktime", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
		// these play through the server's converter (ffmpeg)
		".ts": "video/mp2t", ".m2ts": "video/mp2t", ".mts": "video/mp2t", ".wmv": "video/x-ms-wmv", ".mpg": "video/mpeg", ".mpeg": "video/mpeg",
		".flv": "video/x-flv", ".3gp": "video/3gpp", ".vob": "video/mpeg", ".rmvb": "application/vnd.rn-realmedia-vbr", ".rm": "application/vnd.rn-realmedia", ".divx": "video/x-msvideo"}
	musicExt = map[string]string{".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".flac": "audio/flac", ".wav": "audio/wav"}
	imageExt = map[string]string{".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
	// may not play in a browser: offered, but marked
	iffy = map[string]bool{".mkv": true, ".avi": true, ".mov": true, ".ts": true, ".m2ts": true, ".mts": true, ".wmv": true, ".mpg": true, ".mpeg": true,
		".flv": true, ".3gp": true, ".vob": true, ".rmvb": true, ".rm": true, ".divx": true}
	// endings that are never a video, so Watch doesn't look inside them for a lost one
	notVideo = map[string]bool{".srt": true, ".vtt": true, ".ass": true, ".ssa": true, ".sub": true, ".idx": true, ".sup": true, ".nfo": true, ".txt": true, ".md": true,
		".xml": true, ".json": true, ".gif": true, ".bmp": true, ".tbn": true, ".db": true, ".ini": true, ".url": true, ".lnk": true, ".pdf": true, ".zip": true, ".rar": true,
		".7z": true, ".exe": true, ".mp3": true, ".flac": true, ".m4a": true, ".aac": true, ".ac3": true, ".dts": true, ".ogg": true, ".wav": true, ".opus": true, ".part": true, ".!qb": true, ".crdownload": true}
	artName = regexp.MustCompile(`(?i)^(folder|cover|poster|front|album|show)\.(jpe?g|png|webp)$`)
)

func (h *Hub) lib(id string) *mediaLib {
	for _, l := range h.libList() {
		if l.ID == id {
			return l
		}
	}
	return nil
}

// resolve turns a path inside a library into a real path, refusing anything that escapes it.
func (l *mediaLib) resolve(rel string) (string, error) {
	clean := path.Clean("/" + strings.ReplaceAll(rel, "\\", "/"))
	for _, part := range strings.Split(clean, "/") {
		if strings.HasPrefix(part, ".") {
			return "", errors.New("hidden")
		}
	}
	full := filepath.Join(l.root, filepath.FromSlash(clean))
	real, err := filepath.EvalSymlinks(full)
	if err != nil {
		return "", err
	}
	/* A link inside the library may point somewhere else (a "TV Shows" folder of links to other
	   drives, say), and is followed, the way Plex and Jellyfin do. The path asked for can't climb out
	   by itself: it was cleaned above, so only links someone put in the library lead elsewhere. */
	return real, nil
}

type mediaEntry struct {
	Name       string   `json:"name"`
	Size       int64    `json:"size,omitempty"`
	Mod        int64    `json:"mod,omitempty"`
	Iffy       bool     `json:"iffy,omitempty"`
	Subs       []string `json:"subs,omitempty"`
	Art        string   `json:"art,omitempty"`
	Cover      string   `json:"cover,omitempty"`      // a folder's picture kept elsewhere (path in the library)
	Unreadable bool     `json:"unreadable,omitempty"` // the server isn't allowed to look inside
	Count      int      `json:"count,omitempty"`
	In         string   `json:"in,omitempty"`   // a movie from further down: the folders it's in
	Play       string   `json:"play,omitempty"` // a folder holding one movie: that video, which its poster plays
	Book       string   `json:"book,omitempty"` // Read: a folder with no picture shows the cover of this book in it
}

// firstBook: for a comics/books folder without a picture, the first book inside it (or in its
// first subfolder), whose own cover stands for the folder
func firstBook(root, dir string, ents []os.DirEntry, exts map[string]string, depth int) string {
	names := []string{}
	var sub []string
	for _, e := range ents {
		n := e.Name()
		if strings.HasPrefix(n, ".") {
			continue
		}
		if e.IsDir() {
			sub = append(sub, n)
		} else if x := strings.ToLower(filepath.Ext(n)); exts[x] != "" && x != ".txt" && x != ".pdf" {
			names = append(names, n)
		}
	}
	sort.Slice(names, func(i, j int) bool { return strings.ToLower(names[i]) < strings.ToLower(names[j]) })
	if len(names) > 0 {
		if rel, err := filepath.Rel(root, filepath.Join(dir, names[0])); err == nil {
			return filepath.ToSlash(rel)
		}
	}
	if depth <= 0 {
		return ""
	}
	sort.Slice(sub, func(i, j int) bool { return strings.ToLower(sub[i]) < strings.ToLower(sub[j]) })
	for i, n := range sub {
		if i >= 3 {
			break
		}
		if in, err := os.ReadDir(filepath.Join(dir, n)); err == nil {
			if b := firstBook(root, filepath.Join(dir, n), in, exts, depth-1); b != "" {
				return b
			}
		}
	}
	return ""
}

func (h *Hub) media(w http.ResponseWriter, r *http.Request, what string) {
	u := acct.userFor(r)
	if u == nil {
		u = linkUser(r, what) // a one-file link handed to another video app
	}
	var sh *OutShare
	if u == nil {
		if sh = shareFor(r); sh == nil {
			fail(w, 403, "Sign in to this server first.")
			return
		}
	}
	if what == "link" {
		if u == nil {
			fail(w, 403, "Sign in to this server first.")
			return
		}
		mediaLink(w, r, u)
		return
	}
	if what == "tts" { // read aloud in one of the server's natural voices (voices.go)
		if u == nil {
			fail(w, 403, "Sign in to this server first.")
			return
		}
		h.ttsSpeak(w, r)
		return
	}
	if u != nil && h.proxyFriend(w, r, u, what) {
		return
	}
	q := r.URL.Query()
	if what == "libs" {
		out := []mediaLib{}
		for _, l := range h.libList() {
			if sh != nil && !contains(sh.Libs, l.ID) {
				continue
			}
			c := *l
			c.CanUp = u.canUpload(l)
			if c.Banner = h.bannerOf(l) != ""; !c.Banner {
				c.Collage = collageOf(l)
			}
			out = append(out, c)
		}
		resp := map[string]any{"libs": out}
		if u != nil {
			out = append(out, h.friendLibs(u, r)...)
			resp["libs"] = out
			resp["me"] = map[string]any{"name": u.Display, "owner": u.is("admin"), "role": u.Role}
		}
		jsonOut(w, 200, resp)
		return
	}
	if sh != nil && !contains(sh.Libs, q.Get("lib")) {
		fail(w, 403, "That library isn't shared with you.")
		return
	}
	if what == "banner" {
		l := h.lib(q.Get("lib"))
		if l == nil {
			fail(w, 404, "No such library.")
			return
		}
		h.banner(w, r, u, l)
		return
	}
	if what == "file" || what == "stream" {
		if rg := r.Header.Get("Range"); rg == "" || strings.HasPrefix(rg, "bytes=0-") {
			if ext := strings.ToLower(filepath.Ext(q.Get("path"))); videoExt[ext] != "" {
				who := "a friend's server"
				if u != nil {
					who = u.Display
				}
				log.Printf("video: %s asked for %s (%s%s)", who, filepath.Base(q.Get("path")), what, map[bool]string{true: ", converting", false: ""}[what == "stream"])
			}
		}
	}
	h.serveMedia(w, r, what)
}

func (h *Hub) serveMedia(w http.ResponseWriter, r *http.Request, what string) {
	q := r.URL.Query()
	l := h.lib(q.Get("lib"))
	if l == nil {
		fail(w, 404, "No such library.")
		return
	}
	p, err := l.resolve(q.Get("path"))
	if err != nil {
		fail(w, 404, "Not found.")
		return
	}
	switch what {
	case "list":
		h.mediaList(w, l, p)
	case "file":
		st, err := os.Stat(p)
		if err != nil || st.IsDir() {
			fail(w, 404, "Not found.")
			return
		}
		ext := strings.ToLower(filepath.Ext(p))
		ct := videoExt[ext]
		if ct == "" {
			ct = musicExt[ext]
		}
		if ct == "" {
			ct = docExt[ext]
		}
		if ct == "" {
			ct = imageExt[ext]
		}
		if ct == "" {
			ct = comicExt[ext]
		}
		if ct == "" && (ext == ".srt" || ext == ".vtt") {
			ct = "text/plain; charset=utf-8"
		}
		if ct == "" {
			fail(w, 403, "Not a media file.")
			return
		}
		if q.Get("via") == "phone" && r.Header.Get("Range") == "" || q.Get("via") == "phone" && strings.HasPrefix(r.Header.Get("Range"), "bytes=0-") {
			log.Printf("hub: the phone's player opened %s", filepath.Base(p))
		}
		if q.Get("dl") == "1" { // Download: save it rather than play it
			w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": filepath.Base(p)}))
		}
		f, err := os.Open(p)
		if err != nil {
			fail(w, 404, "Not found.")
			return
		}
		defer f.Close()
		w.Header().Set("Content-Type", ct)
		w.Header().Set("Cache-Control", "private, max-age=3600")
		http.ServeContent(w, r, "", st.ModTime(), f)
	case "pages":
		h.comicPages(w, l, p)
	case "page":
		n, _ := strconv.Atoi(q.Get("n"))
		wd, _ := strconv.Atoi(q.Get("w"))
		h.comicPage(w, l, p, n, wd)
	case "cover":
		h.cover(w, r, l, p)
	case "thumb":
		h.mediaThumb(w, r, l, p)
	case "probe":
		h.mediaProbe(w, p)
	case "stream":
		h.mediaStream(w, r, p)
	case "seekpoint":
		start, _ := strconv.ParseFloat(q.Get("start"), 64)
		jsonOut(w, 200, map[string]float64{"at": keyframeAt(p, start)})
	case "subtrack": // a subtitle track inside the video file, as WebVTT
		if videoExt[strings.ToLower(filepath.Ext(p))] == "" || !haveFFmpeg() {
			fail(w, 404, "Not found.")
			return
		}
		n, _ := strconv.Atoi(q.Get("n"))
		ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
		defer cancel()
		out, err := exec.CommandContext(ctx, toolPath("ffmpeg"), "-hide_banner", "-loglevel", "error", "-nostdin", "-i", p, "-map", "0:s:"+strconv.Itoa(n), "-f", "webvtt", "pipe:1").Output()
		if err != nil || len(out) == 0 {
			fail(w, 404, "Couldn't read those subtitles.")
			return
		}
		vtt := string(out)
		if sh, _ := strconv.ParseFloat(q.Get("shift"), 64); sh > 0 {
			vtt = shiftVTT(vtt, sh)
		}
		w.Header().Set("Content-Type", "text/vtt; charset=utf-8")
		w.Write([]byte(vtt))
	case "sub":
		ext := strings.ToLower(filepath.Ext(p))
		if ext != ".srt" && ext != ".vtt" {
			fail(w, 403, "Not subtitles.")
			return
		}
		b, err := os.ReadFile(p)
		if err != nil || len(b) > 4<<20 {
			fail(w, 404, "Not found.")
			return
		}
		w.Header().Set("Content-Type", "text/vtt; charset=utf-8")
		vtt := toVTT(string(b), ext)
		if sh, _ := strconv.ParseFloat(q.Get("shift"), 64); sh > 0 {
			vtt = shiftVTT(vtt, sh)
		}
		w.Write([]byte(vtt))
	}
}

func (h *Hub) mediaList(w http.ResponseWriter, l *mediaLib, dir string) {
	ents, err := os.ReadDir(dir)
	if err != nil {
		fail(w, 404, "Can't read that folder.")
		return
	}
	exts := kindExt(l.Kind)
	var dirs, files []mediaEntry
	isVid := func(n string) bool { return exts[strings.ToLower(filepath.Ext(n))] != "" }
	// pictures already here: each video's own (by name), and the folder's
	pics := videoCovers(ents, isVid)
	have := map[string]string{} // lower-case name → the real one
	for _, e := range ents {
		have[strings.ToLower(e.Name())] = e.Name()
	}
	art, _ := folderCover(dir, ents, isVid)
	if strings.HasPrefix(art, "../") {
		art = "" // a season's picture kept in the show folder: Watch gets it through "cover" below
	}
	subs := map[string][]string{}
	sniffed, lost := 0, []string{}
	skipped, nskipped := []map[string]string{}, 0 // what isn't shown, so an empty folder can say why
	skip := func(n, why string) {
		nskipped++
		if len(skipped) < 5 {
			skipped = append(skipped, map[string]string{"name": n, "why": why})
		}
	}
	for _, e := range ents {
		n := e.Name()
		if strings.HasPrefix(n, ".") {
			continue
		}
		isDir := e.IsDir()
		if e.Type()&os.ModeSymlink != 0 { // a link: what it points to
			st, err := os.Stat(filepath.Join(dir, n))
			if err != nil {
				skip(n, "a link to something the server can't reach")
				continue
			}
			isDir = st.IsDir()
		}
		if isDir {
			d := mediaEntry{Name: n}
			// a folder's picture and how many things are in it, without walking deeper
			inner, err := os.ReadDir(filepath.Join(dir, n))
			if err != nil {
				d.Unreadable = true
			}
			if err == nil {
				d.Art, _ = folderCover(filepath.Join(dir, n), inner, isVid)
				if strings.HasPrefix(d.Art, "../") { // Plex/Kodi "season01-poster.jpg" in the show folder
					if rel, err := filepath.Rel(l.root, filepath.Join(dir, n, d.Art)); err == nil && !strings.HasPrefix(rel, "..") {
						d.Cover = filepath.ToSlash(rel)
					}
					d.Art = ""
				}
				if d.Art == "" && d.Cover == "" && (l.Kind == "comics" || l.Kind == "books") {
					d.Book = firstBook(l.root, filepath.Join(dir, n), inner, exts, 1)
				}
				for _, x := range inner {
					if strings.HasPrefix(x.Name(), ".") {
						continue
					}
					if x.IsDir() || exts[strings.ToLower(filepath.Ext(x.Name()))] != "" {
						d.Count++
					}
				}
			}
			dirs = append(dirs, d)
			continue
		}
		ext := strings.ToLower(filepath.Ext(n))
		if ext == ".srt" || ext == ".vtt" {
			base := strings.TrimSuffix(n, filepath.Ext(n))
			base = strings.TrimSuffix(base, filepath.Ext(base)) // "Show.S01E01.en.srt" goes with "Show.S01E01.mp4" too
			subs[strings.ToLower(base)] = append(subs[strings.ToLower(base)], n)
			if b2 := strings.TrimSuffix(n, filepath.Ext(n)); b2 != base {
				subs[strings.ToLower(b2)] = append(subs[strings.ToLower(b2)], n)
			}
			continue
		}
		if exts[ext] == "" {
			// a video whose ending was lost (renamed by hand): say so, so it can be fixed in Server files
			if l.Kind == "video" && imageExt[ext] == "" && !notVideo[ext] && sniffed < 40 {
				sniffed++
				if x := sniffExt(filepath.Join(dir, n)); videoExt[x] != "" {
					lost = append(lost, n)
					continue
				}
			}
			if imageExt[ext] == "" && !notVideo[ext] {
				skip(n, "not a kind of file this tab plays")
			}
			continue
		}
		info, _ := e.Info()
		f := mediaEntry{Name: n, Iffy: iffy[ext] && !haveFFmpeg()}
		if info != nil {
			f.Size, f.Mod = info.Size(), info.ModTime().Unix()
		}
		files = append(files, f)
	}
	for i := range files {
		files[i].Subs = uniq(subs[strings.ToLower(strings.TrimSuffix(files[i].Name, filepath.Ext(files[i].Name)))])
		base := strings.TrimSuffix(files[i].Name, filepath.Ext(files[i].Name))
		for _, x := range artExts { // one chosen in Sol Light wins
			if real, ok := have[strings.ToLower(base+"-poster"+x)]; ok {
				files[i].Art = real
				break
			}
		}
		if p, ok := pics[files[i].Name]; ok && files[i].Art == "" {
			files[i].Art = p.Name()
		}
	}
	sort.Slice(dirs, func(i, j int) bool { return strings.ToLower(dirs[i].Name) < strings.ToLower(dirs[j].Name) })
	if dirs == nil {
		dirs = []mediaEntry{}
	}
	if files == nil {
		files = []mediaEntry{}
	}
	// cover: the picture this folder shows (its own, or its show's), for season tiles that have none
	cover := ""
	if a := inheritedArt(l.root, dir); a != "" {
		if rel, err := filepath.Rel(l.root, a); err == nil {
			cover = filepath.ToSlash(rel)
		}
	}
	// movies kept one to a folder (for their pictures) play straight from their poster (movies.go);
	// gathering movies from further down is done by hand now, with Watch menus (menus.go)
	var more bool
	if l.Kind == "video" {
		for i := range dirs {
			if seasonNum(dirs[i].Name) < 0 { // a season stays a season, even with one episode
				dirs[i].Play = soloVideo(filepath.Join(dir, dirs[i].Name), isVid)
			}
		}
	}
	jsonOut(w, 200, map[string]any{"more": more, "dirs": dirs, "files": files, "art": art, "cover": cover, "lost": lost, "skipped": skipped, "nskipped": nskipped, "at": time.Now().Unix()})
}

func uniq(s []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, x := range s {
		if !seen[x] {
			seen[x] = true
			out = append(out, x)
		}
	}
	return out
}

var srtTime = regexp.MustCompile(`(\d{2}:\d{2}:\d{2}),(\d{3})`)

func toVTT(s, ext string) string {
	s = strings.TrimPrefix(s, "\ufeff")
	s = strings.ReplaceAll(s, "\r\n", "\n")
	if ext == ".vtt" {
		return s
	}
	return "WEBVTT\n\n" + srtTime.ReplaceAllString(s, "$1.$2")
}

// ---------------------------------------------------------------- fixing sound on the fly
// Browsers can't play Dolby (AC3/E-AC3) or DTS sound, and can't open most MKV files. When a video
// needs it, the hub runs ffmpeg to repackage it as it streams: the picture is copied untouched and
// only the sound is converted (to AAC), which is quick. Very old video formats are converted fully.

type probeInfo struct {
	Mode     string  `json:"mode"` // direct | remux | transcode | noffmpeg | unknown
	Duration float64 `json:"duration"`
	Video    string  `json:"video"`
	Audio    string  `json:"audio"`
	Channels int     `json:"channels,omitempty"` // sound channels: 6 is 5.1, 8 is 7.1
	Why      string  `json:"why,omitempty"`
	NoFF     bool    `json:"noFFmpeg,omitempty"` // the server has no ffmpeg/ffprobe
	// every sound track (languages, commentary) and every text subtitle track inside the file
	Audios []trackInfo `json:"audios,omitempty"`
	Subs   []trackInfo `json:"subs,omitempty"`
}

type trackInfo struct {
	N        int    `json:"n"` // its number among the file's tracks of that kind
	Lang     string `json:"lang,omitempty"`
	Title    string `json:"title,omitempty"`
	Codec    string `json:"codec,omitempty"`
	Channels int    `json:"channels,omitempty"`
	Default  bool   `json:"default,omitempty"`
}

// text subtitles ffmpeg can turn into WebVTT (picture ones, like DVD and Blu-ray subtitles, can't be)
var textSubs = map[string]bool{"subrip": true, "ass": true, "ssa": true, "mov_text": true, "webvtt": true, "text": true}

var (
	probeMu    sync.Mutex
	probeCache = map[string]probeInfo{}
	streamSlot = make(chan struct{}, 6) // at most six conversions at once (watching together, everyone has one, and a jump briefly makes two)
	browserV   = map[string]bool{"h264": true, "vp8": true, "vp9": true, "av1": true, "hevc": true}
	browserA   = map[string]bool{"aac": true, "mp3": true, "opus": true, "vorbis": true, "flac": true}
	directBox  = map[string]bool{".mp4": true, ".m4v": true, ".webm": true, ".mov": true, ".ogv": true}
)

func probeFile(p string) probeInfo {
	st, err := os.Stat(p)
	if err != nil {
		return probeInfo{Mode: "unknown"}
	}
	key := fmt.Sprintf("%s|%d|%d", p, st.Size(), st.ModTime().Unix())
	probeMu.Lock()
	if v, ok := probeCache[key]; ok {
		probeMu.Unlock()
		return v
	}
	probeMu.Unlock()
	if !haveTool("ffprobe") || !haveTool("ffmpeg") {
		// can't look inside: files in a box browsers open are worth trying as they are
		if directBox[strings.ToLower(filepath.Ext(p))] {
			return probeInfo{Mode: "direct", NoFF: true}
		}
		return probeInfo{Mode: "noffmpeg", NoFF: true}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, toolPath("ffprobe"), "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", p).Output()
	if err != nil {
		return probeInfo{Mode: "unknown"}
	}
	var pr struct {
		Format struct {
			Duration string `json:"duration"`
		} `json:"format"`
		Streams []struct {
			Type        string            `json:"codec_type"`
			Codec       string            `json:"codec_name"`
			Channels    int               `json:"channels"`
			Tags        map[string]string `json:"tags"`
			Disposition map[string]int    `json:"disposition"`
		} `json:"streams"`
	}
	json.Unmarshal(out, &pr)
	info := probeInfo{}
	info.Duration, _ = strconv.ParseFloat(pr.Format.Duration, 64)
	na, ns := 0, 0
	for _, s := range pr.Streams {
		t := trackInfo{Lang: firstOf(s.Tags["language"], s.Tags["LANGUAGE"]), Title: s.Tags["title"], Codec: s.Codec, Channels: s.Channels, Default: s.Disposition["default"] == 1}
		if t.Lang == "und" {
			t.Lang = ""
		}
		if s.Type == "audio" {
			t.N = na
			na++
			info.Audios = append(info.Audios, t)
		}
		if s.Type == "subtitle" {
			t.N = ns
			ns++
			if textSubs[s.Codec] {
				info.Subs = append(info.Subs, t)
			}
		}
		if s.Type == "video" && info.Video == "" && s.Codec != "mjpeg" && s.Codec != "png" {
			info.Video = s.Codec
		}
		if s.Type == "audio" && info.Audio == "" {
			info.Audio, info.Channels = s.Codec, s.Channels
		}
	}
	ext := strings.ToLower(filepath.Ext(p))
	switch {
	case info.Video == "":
		info.Mode = "unknown"
	case directBox[ext] && browserV[info.Video] && (info.Audio == "" || browserA[info.Audio]):
		info.Mode = "direct"
	case browserV[info.Video]:
		info.Mode, info.Why = "remux", "sound"
		if info.Audio == "" || browserA[info.Audio] {
			info.Why = "container"
		}
	default:
		info.Mode, info.Why = "transcode", "video"
	}
	if info.Mode != "direct" {
		if !haveTool("ffmpeg") {
			info.Mode = "noffmpeg"
		}
	}
	probeMu.Lock()
	probeCache[key] = info
	probeMu.Unlock()
	return info
}

func (h *Hub) mediaProbe(w http.ResponseWriter, p string) {
	ext := strings.ToLower(filepath.Ext(p))
	if videoExt[ext] == "" {
		jsonOut(w, 200, probeInfo{Mode: "direct"})
		return
	}
	jsonOut(w, 200, probeFile(p))
}

func (h *Hub) mediaStream(w http.ResponseWriter, r *http.Request, p string) {
	if videoExt[strings.ToLower(filepath.Ext(p))] == "" {
		fail(w, 403, "Not a video.")
		return
	}
	info := probeFile(p)
	// v=x264: this device can't show the picture (often HEVC/H.265 on a PC without the decoder),
	// so convert the picture too
	if r.URL.Query().Get("v") == "x264" && info.Video != "" {
		if haveTool("ffmpeg") {
			info.Mode = "transcode"
		}
	}
	// a=aac: this device played it silently, so convert the sound (the picture is copied as it is)
	if r.URL.Query().Get("a") == "aac" && info.Mode == "direct" {
		info.Mode = "remux"
	}
	// at=N: another sound track (another language, say): picked out by the server
	audioTrack := 0
	if n, err := strconv.Atoi(r.URL.Query().Get("at")); err == nil && n >= 0 && n < len(info.Audios) && (n > 0 || len(info.Audios) > 1) {
		// at=0 is a choice too: players left to themselves may take a track marked "default" instead
		audioTrack = n
		info.Channels = info.Audios[n].Channels
		if info.Mode == "direct" {
			info.Mode = "remux"
		}
	}
	if info.Mode != "remux" && info.Mode != "transcode" {
		fail(w, 400, "This video doesn't need converting.")
		return
	}
	hls := r.URL.Query().Get("f") == "hls"
	if !hls { // an HLS conversion runs on by itself and takes its own place in the queue
		select {
		case streamSlot <- struct{}{}:
			defer func() { <-streamSlot }()
		default:
			fail(w, 503, "The server is already converting several videos. Try again in a moment.")
			return
		}
	}
	start, _ := strconv.ParseFloat(r.URL.Query().Get("start"), 64)
	if start < 0 {
		start = 0
	}
	args := []string{"-hide_banner", "-loglevel", "error", "-nostdin"}
	if start > 0 {
		args = append(args, "-ss", strconv.FormatFloat(start, 'f', 2, 64))
	}
	args = append(args, "-i", p, "-map", "0:v:0", "-map", "0:a:"+strconv.Itoa(audioTrack)+"?", "-sn", "-dn")
	if info.Mode == "transcode" {
		// h=720: the viewer kept running out, so send a smaller picture the server can keep up with
		scale := "scale='min(1920,iw)':-2"
		if r.URL.Query().Get("h") == "720" {
			scale = "scale='min(1280,iw)':-2"
		}
		args = append(args, "-c:v", "libx264", "-preset", "superfast", "-tune", "fastdecode", "-crf", "22", "-g", "48", "-vf", scale, "-pix_fmt", "yuv420p", "-threads", "0")
	} else {
		args = append(args, "-c:v", "copy")
		if info.Video == "hevc" {
			args = append(args, "-tag:v", "hvc1")
		}
	}
	args = append(args, "-c:a", "aac", "-b:a", "192k")
	// Surround sound folded down to two speakers. The usual way drops the bass channel and
	// tucks the voices back, which is what sounded tinny; this keeps the bass and the voices up.
	switch info.Channels {
	case 6: // 5.1: FL FR FC LFE SL SR
		args = append(args, "-af", "pan=stereo|c0<c0+0.8*c2+0.6*c3+0.6*c4|c1<c1+0.8*c2+0.6*c3+0.6*c5,volume=2.6,alimiter=limit=0.97")
	case 8: // 7.1: FL FR FC LFE BL BR SL SR
		args = append(args, "-af", "pan=stereo|c0<c0+0.8*c2+0.6*c3+0.5*c4+0.5*c6|c1<c1+0.8*c2+0.6*c3+0.5*c5+0.5*c7,volume=2.9,alimiter=limit=0.97")
	default:
		args = append(args, "-ac", "2")
	}
	if hls {
		h.startHLS(w, r, p, args, info, start)
		return
	}
	// f=ts: for Android's own video player, which won't stream the browsers' kind of MP4 as it's
	// being made, but plays an MPEG-TS stream (what TV broadcasts use) as it arrives
	ts := r.URL.Query().Get("f") == "ts"
	ctype := "video/mp4"
	if ts {
		if info.Video == "hevc" { // the hvc1 tag is for MP4 only
			for i := range args {
				if args[i] == "-tag:v" {
					args = append(args[:i], args[i+2:]...)
					break
				}
			}
		}
		args = append(args, "-f", "mpegts", "-mpegts_flags", "+resend_headers", "pipe:1")
		ctype = "video/mp2t"
	} else {
		args = append(args, "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1")
	}
	log.Printf("hub: converting %s from %.0fs for %s (%s%s)", filepath.Base(p), start, map[bool]string{true: "the phone's player", false: "the in-app player"}[ts], info.Mode, map[bool]string{true: ", smaller picture", false: ""}[r.URL.Query().Get("h") == "720"])
	cmd := exec.CommandContext(r.Context(), toolPath("ffmpeg"), args...)
	cmd.Stdout = w
	var errBuf tailBuf
	cmd.Stderr = &errBuf
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Duration", strconv.FormatFloat(info.Duration, 'f', 2, 64))
	if err := cmd.Run(); err != nil && r.Context().Err() == nil {
		log.Printf("hub: converting %s: %v %s", filepath.Base(p), err, errBuf.String())
	}
}

// tailBuf keeps the last bit of what a helper program printed, for the log.
type tailBuf struct{ b []byte }

func (t *tailBuf) Write(p []byte) (int, error) {
	t.b = append(t.b, p...)
	if len(t.b) > 600 {
		t.b = t.b[len(t.b)-600:]
	}
	return len(p), nil
}
func (t *tailBuf) String() string { return strings.TrimSpace(string(t.b)) }

var vttTime = regexp.MustCompile(`(?:(\d+):)?(\d{2}):(\d{2})\.(\d{3})`)

// shiftVTT moves every cue earlier, for a video that was started part-way through.
func shiftVTT(s string, by float64) string {
	return vttTime.ReplaceAllStringFunc(s, func(m string) string {
		g := vttTime.FindStringSubmatch(m)
		hh, _ := strconv.Atoi(g[1])
		mm, _ := strconv.Atoi(g[2])
		ss, _ := strconv.Atoi(g[3])
		ms, _ := strconv.Atoi(g[4])
		t := float64(hh*3600+mm*60+ss) + float64(ms)/1000 - by
		if t < 0 {
			t = 0
		}
		total := int(t * 1000)
		return fmt.Sprintf("%02d:%02d:%02d.%03d", total/3600000, total/60000%60, total/1000%60, total%1000)
	})
}

func haveFFmpeg() bool { return haveTool("ffmpeg") }

// keyframeAt finds where a copied (not re-encoded) stream asked to start at `start` really starts:
// the keyframe at or just before it.
func keyframeAt(p string, start float64) float64 {
	if start <= 0 || probeFile(p).Mode != "remux" {
		return start
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, toolPath("ffprobe"), "-v", "error", "-select_streams", "v:0",
		"-read_intervals", strconv.FormatFloat(start, 'f', 2, 64)+"%+#1", "-show_entries", "packet=pts_time,flags", "-of", "csv=p=0", p).Output()
	if err != nil {
		return start
	}
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		f := strings.Split(line, ",")
		if t, err := strconv.ParseFloat(f[0], 64); err == nil && t <= start+0.5 {
			return t
		}
	}
	return start
}

/*
HLS, for Android's own video player: the server converts into short numbered pieces plus a list of

	them, and the phone plays the pieces as they appear. That's the way Android's player is built to
	take video that's still being made; a single never-ending stream made it give up early and say
	it had finished. A conversion stops when nobody has asked for a piece for 90 seconds, and its
	pieces are cleared away 10 minutes later.
*/
type hlsJob struct {
	dir  string
	last time.Time
	stop context.CancelFunc
	done chan struct{}
}

var (
	hlsMu    sync.Mutex
	hlsClean sync.Once
	hlsJobs  = map[string]*hlsJob{}
	reHLS    = regexp.MustCompile(`^([0-9a-f]{32})/(index\.m3u8|s\d{5}\.ts)$`)
)

func (h *Hub) startHLS(w http.ResponseWriter, r *http.Request, p string, args []string, info probeInfo, start float64) {
	select {
	case streamSlot <- struct{}{}:
	default:
		fail(w, 503, "The server is already converting several videos. Try again in a moment.")
		return
	}
	hlsClean.Do(func() { os.RemoveAll(filepath.Join(h.dir, "hls")) }) // left over from before a restart
	id := randHex(16)
	dir := filepath.Join(h.dir, "hls", id)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		<-streamSlot
		fail(w, 500, "Couldn't make room to convert the video.")
		return
	}
	if info.Video == "hevc" { // the hvc1 tag is for MP4 only
		for i := range args {
			if args[i] == "-tag:v" {
				args = append(args[:i], args[i+2:]...)
				break
			}
		}
	}
	args = append(args, "-f", "hls", "-hls_time", "4", "-hls_list_size", "0", "-hls_playlist_type", "event",
		"-hls_flags", "independent_segments+temp_file", "-hls_segment_filename", filepath.Join(dir, "s%05d.ts"), filepath.Join(dir, "index.m3u8"))
	ctx, cancel := context.WithCancel(context.Background())
	job := &hlsJob{dir: dir, last: time.Now(), stop: cancel, done: make(chan struct{})}
	hlsMu.Lock()
	hlsJobs[id] = job
	hlsMu.Unlock()
	log.Printf("hub: converting %s from %.0fs for the phone's player (%s, in pieces)", filepath.Base(p), start, info.Mode)
	go func() {
		err := exec.CommandContext(ctx, toolPath("ffmpeg"), args...).Run()
		if err != nil && ctx.Err() == nil {
			log.Printf("hub: converting %s: %v", filepath.Base(p), err)
		}
		<-streamSlot
		close(job.done)
	}()
	go func() { // tidy up
		for range time.Tick(15 * time.Second) {
			hlsMu.Lock()
			idle := time.Since(job.last)
			hlsMu.Unlock()
			if idle > 90*time.Second {
				cancel()
			}
			if idle > 10*time.Minute {
				<-job.done
				os.RemoveAll(dir)
				hlsMu.Lock()
				delete(hlsJobs, id)
				hlsMu.Unlock()
				return
			}
		}
	}()
	// hand the phone the list once the first piece is ready
	list := filepath.Join(dir, "index.m3u8")
	for t := time.Now(); time.Since(t) < 60*time.Second; time.Sleep(300 * time.Millisecond) {
		if b, err := os.ReadFile(list); err == nil && strings.Contains(string(b), ".ts") {
			http.Redirect(w, r, "/hub/hls/"+id+"/index.m3u8", http.StatusFound)
			return
		}
		select {
		case <-job.done:
			fail(w, 500, "The server couldn't convert this video.")
			return
		case <-r.Context().Done():
			return
		default:
		}
	}
	fail(w, 504, "The server is taking too long to start this video.")
}

func (h *Hub) hlsFile(w http.ResponseWriter, r *http.Request, rest string) {
	m := reHLS.FindStringSubmatch(rest)
	if m == nil {
		http.NotFound(w, r)
		return
	}
	hlsMu.Lock()
	job := hlsJobs[m[1]]
	if job != nil {
		job.last = time.Now()
	}
	hlsMu.Unlock()
	if job == nil {
		http.NotFound(w, r)
		return
	}
	if strings.HasSuffix(m[2], ".m3u8") {
		w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
	} else {
		w.Header().Set("Content-Type", "video/mp2t")
	}
	w.Header().Set("Cache-Control", "no-store")
	http.ServeFile(w, r, filepath.Join(job.dir, m[2]))
}
