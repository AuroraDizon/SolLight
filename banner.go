package main

/* The big buttons for each library at the top of Watch (and Read and Music) get a real picture:
   one an admin picks in the app (kept in <data>/banners, so the media folders can
   stay read-only), or a banner.jpg / fanart.jpg / backdrop.jpg at the top of the library's folder.
   Without either, the app shows the covers of the first few folders inside, side by side. */

import (
	"bytes"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

var bannerNames = []string{"banner", "fanart", "backdrop", "background"}

func (h *Hub) bannerFile(id string) string {
	for _, x := range artExts {
		p := filepath.Join(h.dir, "banners", id+x)
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return ""
}

// bannerOf: the library's banner picture, or "".
func (h *Hub) bannerOf(l *mediaLib) string {
	if p := h.bannerFile(l.ID); p != "" {
		return p
	}
	ents, err := os.ReadDir(l.root)
	if err != nil {
		return ""
	}
	have := map[string]string{}
	for _, e := range ents {
		have[strings.ToLower(e.Name())] = e.Name()
	}
	for _, n := range bannerNames {
		for _, x := range artExts {
			if real, ok := have[n+x]; ok {
				return filepath.Join(l.root, real)
			}
		}
	}
	return ""
}

// collageOf: covers of up to 4 folders at the top of the library, as paths in the library.
func collageOf(l *mediaLib) []string {
	ents, err := os.ReadDir(l.root)
	if err != nil {
		return nil
	}
	isVid := func(n string) bool { return kindExt(l.Kind)[strings.ToLower(filepath.Ext(n))] != "" }
	out := []string{}
	looked := 0
	for _, e := range ents {
		if len(out) >= 4 || looked >= 24 {
			break
		}
		n := e.Name()
		if strings.HasPrefix(n, ".") {
			continue
		}
		d := filepath.Join(l.root, n)
		if st, err := os.Stat(d); err != nil || !st.IsDir() {
			continue
		}
		looked++
		inner, err := os.ReadDir(d)
		if err != nil {
			continue
		}
		if a, _ := folderCover(d, inner, isVid); a != "" && !strings.HasPrefix(a, "../") {
			out = append(out, n+"/"+a)
		}
	}
	return out
}

// GET /hub/media/banner?lib: the picture. POST ?lib (admins): a new one in the body, or remove=1.
func (h *Hub) banner(w http.ResponseWriter, r *http.Request, u *User, l *mediaLib) {
	if r.Method == "GET" {
		p := h.bannerOf(l)
		if p == "" {
			fail(w, 404, "No banner.")
			return
		}
		w.Header().Set("Cache-Control", "private, max-age=300")
		http.ServeFile(w, r, p)
		return
	}
	if !u.manages() {
		fail(w, 403, "Only the server's admins and managers can change a library's picture.")
		return
	}
	for _, x := range artExts {
		os.Remove(filepath.Join(h.dir, "banners", l.ID+x))
	}
	if r.URL.Query().Get("remove") == "1" {
		jsonOut(w, 200, map[string]any{"ok": true})
		return
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, 30<<20+1))
	if err != nil || len(b) == 0 || len(b) > 30<<20 {
		fail(w, 400, "Pick a JPEG, PNG or WebP picture of 30 MB at most.")
		return
	}
	ext := ""
	switch {
	case bytes.HasPrefix(b, []byte("\xff\xd8\xff")):
		ext = ".jpg"
	case bytes.HasPrefix(b, []byte("\x89PNG")):
		ext = ".png"
	case len(b) > 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP":
		ext = ".webp"
	default:
		fail(w, 400, "Pick a JPEG, PNG or WebP picture.")
		return
	}
	os.MkdirAll(filepath.Join(h.dir, "banners"), 0o700)
	if err := writeAtomic(filepath.Join(h.dir, "banners", l.ID+ext), b); err != nil {
		fail(w, 500, "The server couldn't save the picture.")
		return
	}
	jsonOut(w, 200, map[string]any{"ok": true})
}
