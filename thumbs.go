package main

// Pictures for the Watch tab when a folder has no poster.jpg: the server grabs a frame from the
// video with ffmpeg and keeps it (in the data folder, under thumbs) so it's only made once.

import (
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"math"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

var thumbSlots = make(chan struct{}, 2) // at most two frames being grabbed at once

// firstVideo finds a video to take a picture from: in the folder, or one or two folders down.
func firstVideo(dir string, depth int) string {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	sort.Slice(ents, func(i, j int) bool { return strings.ToLower(ents[i].Name()) < strings.ToLower(ents[j].Name()) })
	for _, e := range ents {
		if !e.IsDir() && videoExt[strings.ToLower(filepath.Ext(e.Name()))] != "" && !strings.HasPrefix(e.Name(), ".") {
			return filepath.Join(dir, e.Name())
		}
	}
	if depth > 0 {
		for _, e := range ents {
			if e.IsDir() && !strings.HasPrefix(e.Name(), ".") {
				if v := firstVideo(filepath.Join(dir, e.Name()), depth-1); v != "" {
					return v
				}
			}
		}
	}
	return ""
}

func (h *Hub) mediaThumb(w http.ResponseWriter, r *http.Request, l *mediaLib, p string) {
	st, err := os.Stat(p)
	if err != nil {
		fail(w, 404, "Not found.")
		return
	}
	src := p
	if st.IsDir() {
		if src = firstVideo(p, 2); src == "" {
			fail(w, 404, "No video here.")
			return
		}
		if st, err = os.Stat(src); err != nil {
			fail(w, 404, "Not found.")
			return
		}
	} else if videoExt[strings.ToLower(filepath.Ext(p))] == "" {
		fail(w, 404, "Not a video.")
		return
	} else if r.URL.Query().Get("t") == "" {
		if a := coverOf(l.root, p); a != "" { // a picture for this video, or its season's / show's
			w.Header().Set("Cache-Control", "private, max-age=3600")
			http.ServeFile(w, r, a)
			return
		}
	}
	ff := toolPath("ffmpeg")
	if !haveFFmpeg() {
		fail(w, 404, "No ffmpeg on the server.")
		return
	}
	// ?t= a moment in the video (a preview while moving along the bar), to the nearest 10 seconds
	at, width := -1.0, 480
	if t, err := strconv.ParseFloat(r.URL.Query().Get("t"), 64); err == nil && t >= 0 && !st.IsDir() {
		at, width = math.Floor(t/10)*10, 240
	}
	sum := sha1.Sum([]byte(fmt.Sprintf("%s|%d|%d|%g|%d", src, st.Size(), st.ModTime().Unix(), at, width)))
	dir := filepath.Join(h.dir, "thumbs")
	out := filepath.Join(dir, hex.EncodeToString(sum[:])+".jpg")
	if _, err := os.Stat(out); err != nil {
		if _, err := os.Stat(out + ".none"); err == nil { // tried before and couldn't
			fail(w, 404, "No picture.")
			return
		}
		select {
		case thumbSlots <- struct{}{}:
		case <-time.After(20 * time.Second):
			fail(w, 503, "Busy.")
			return
		case <-r.Context().Done():
			return
		}
		err := makeThumb(ff, src, out, at, width)
		<-thumbSlots
		if err != nil {
			os.MkdirAll(dir, 0o755)
			if at < 0 {
				os.WriteFile(out+".none", nil, 0o644)
			}
			fail(w, 404, "No picture.")
			return
		}
	}
	w.Header().Set("Cache-Control", "private, max-age=604800")
	http.ServeFile(w, r, out)
}

// makeThumb takes a frame a fifth of the way in (past the opening titles), 480 wide.
func makeThumb(ff, src, out string, at float64, width int) error {
	if err := os.MkdirAll(filepath.Dir(out), 0o755); err != nil {
		return err
	}
	tries := []float64{at}
	if at < 0 {
		at = 90.0
		if pi := probeFile(src); pi.Duration > 0 {
			at = pi.Duration * 0.2
		}
		tries = []float64{at, 5, 0}
	}
	tmp := out + ".tmp.jpg"
	for _, t := range tries {
		cmd := exec.Command(ff, "-hide_banner", "-loglevel", "error", "-nostdin", "-ss", fmt.Sprintf("%.1f", t), "-i", src,
			"-frames:v", "1", "-vf", fmt.Sprintf("scale=%d:-2", width), "-q:v", "5", "-y", tmp)
		done := make(chan error, 1)
		if err := cmd.Start(); err != nil {
			return err
		}
		go func() { done <- cmd.Wait() }()
		select {
		case err := <-done:
			if fi, e := os.Stat(tmp); err == nil && e == nil && fi.Size() > 0 {
				return os.Rename(tmp, out)
			}
		case <-time.After(30 * time.Second):
			cmd.Process.Kill()
			<-done
		}
	}
	os.Remove(tmp)
	return fmt.Errorf("no frame")
}
