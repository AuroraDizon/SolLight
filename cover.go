package main

/* Cover pictures you choose yourself (Watch › 🖼 on a folder or a video).
   A folder's goes in it as poster.jpg (or .png/.webp); a video's goes beside it as
   "<video name>-poster.jpg", the way Kodi and Plex name them, so other programs see them too.
   Removing one deletes only the picture Sol Light put there; a folder.jpg or cover.jpg the folder
   already had comes back. Admins, and accounts allowed to upload to the library, may change them. */

import (
	"bytes"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

var artExts = []string{".jpg", ".jpeg", ".png", ".webp"}

// fileArt: the picture for this video: one chosen in Sol Light ("<name>-poster.jpg"), else one
// already beside it with the same or a similar name (see covers_auto.go)
func fileArt(video string) string {
	base := strings.TrimSuffix(video, filepath.Ext(video))
	for _, x := range artExts {
		if st, err := os.Stat(base + "-poster" + x); err == nil && st.Mode().IsRegular() {
			return base + "-poster" + x
		}
	}
	dir := filepath.Dir(video)
	ents, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	name := filepath.Base(video)
	if p, ok := videoCovers(ents, func(n string) bool { return n == name })[name]; ok {
		return filepath.Join(dir, p.Name())
	}
	return ""
}

// artPriority: when a folder has several pictures, the one chosen in Sol Light (poster) wins
func artPriority(name string) int {
	n := strings.ToLower(name)
	for i, p := range []string{"poster.", "cover.", "folder.", "front.", "show.", "album."} {
		if strings.HasPrefix(n, p) {
			return i
		}
	}
	return 99
}

// POST /hub/media/setart?lib=&path=  body: the picture (or ?remove=1)
func (h *Hub) setArt(w http.ResponseWriter, r *http.Request, u *User) {
	q := r.URL.Query()
	l := h.lib(q.Get("lib"))
	if l == nil {
		fail(w, 404, "No such library.")
		return
	}
	if !u.manages() {
		fail(w, 403, "Only the server's admins and managers can change the cover pictures.")
		return
	}
	p, err := l.resolve(q.Get("path"))
	if err != nil || q.Get("path") == "" {
		fail(w, 404, "That isn't there.")
		return
	}
	st, err := os.Stat(p)
	if err != nil {
		fail(w, 404, "That isn't there.")
		return
	}
	stem := filepath.Join(p, "poster") // a folder: poster.jpg inside it
	if !st.IsDir() {
		stem = strings.TrimSuffix(p, filepath.Ext(p)) + "-poster"
	}
	remove := func() error {
		for _, x := range artExts {
			if err := os.Remove(stem + x); err != nil && !os.IsNotExist(err) {
				return err
			}
		}
		return nil
	}
	if q.Get("remove") == "1" {
		if err := remove(); err != nil {
			fail(w, 403, "The server isn't allowed to change files in this library's folder.")
			return
		}
		jsonOut(w, 200, map[string]any{"ok": true})
		return
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, 30<<20+1))
	if err != nil || len(b) == 0 {
		fail(w, 400, "The picture didn't arrive.")
		return
	}
	if len(b) > 30<<20 {
		fail(w, 413, "That picture is too big (30 MB at most).")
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
	tmp, err := os.CreateTemp(filepath.Dir(stem), ".sl-art-*")
	if err != nil {
		fail(w, 403, "The server isn't allowed to save into this library's folder. See \"Letting the server read your media\" in the guide (it needs write access, like uploads).")
		return
	}
	_, err = tmp.Write(b)
	tmp.Close()
	if err != nil {
		os.Remove(tmp.Name())
		fail(w, 500, "The server couldn't save the picture.")
		return
	}
	os.Chmod(tmp.Name(), 0o644)
	remove()
	if err := os.Rename(tmp.Name(), stem+ext); err != nil {
		os.Remove(tmp.Name())
		fail(w, 500, "The server couldn't save the picture.")
		return
	}
	jsonOut(w, 200, map[string]any{"ok": true, "art": filepath.Base(stem + ext)})
}

// dirArt: the picture for one folder (see folderCover), as a full path, or ""
func dirArt(dir string) string {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	a, _ := folderCover(dir, ents, isVideoName)
	if a == "" {
		return ""
	}
	return filepath.Clean(filepath.Join(dir, a)) // "../season01-poster.jpg" is in the show folder
}

func isVideoName(n string) bool { return videoExt[strings.ToLower(filepath.Ext(n))] != "" }

/*
inheritedArt: a TV show's episodes and seasons borrow the nearest cover above them: the season

	folder's, then the show's. It stops below the library's own top folder, so one picture there
	doesn't end up on every show.
*/
func inheritedArt(root, dir string) string {
	root = filepath.Clean(root)
	for d := filepath.Clean(dir); d != root && underDir(d, root); d = filepath.Dir(d) {
		if a := dirArt(d); a != "" {
			return a
		}
	}
	return ""
}

// coverOf: what a video shows as its picture: its own, else its season's or show's
func coverOf(root, video string) string {
	if a := fileArt(video); a != "" {
		return a
	}
	return inheritedArt(root, filepath.Dir(video))
}
