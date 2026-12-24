package main

/* Uploading into the shared libraries (videos, music, comics, books), for accounts allowed to:
   admins can add to all of them; other accounts only to the libraries the admin picked for them
   in the admin panel. Files go into the folder that's open. */

import (
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

func (h *Hub) uploadLib(w http.ResponseWriter, r *http.Request) (*mediaLib, string, bool) {
	u := acct.userFor(r)
	if u == nil {
		fail(w, 403, "Sign in to this server first.")
		return nil, "", false
	}
	q := r.URL.Query()
	l := h.lib(q.Get("lib"))
	if l == nil {
		fail(w, 404, "No such library.")
		return nil, "", false
	}
	if !u.canUpload(l) {
		fail(w, 403, "Your account isn't allowed to upload here. The server's admin can allow it in the admin panel.")
		return nil, "", false
	}
	dir, err := l.resolve(q.Get("path"))
	if err != nil {
		fail(w, 404, "That folder isn't there.")
		return nil, "", false
	}
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		fail(w, 404, "That folder isn't there.")
		return nil, "", false
	}
	return l, dir, true
}

var badName = regexp.MustCompile(`[\x00-\x1f/\\:*?"<>|]`)

func cleanFileName(n string) string {
	n = strings.ReplaceAll(n, "\\", "/")
	n = filepath.Base(n)
	n = strings.TrimSpace(badName.ReplaceAllString(n, "_"))
	return strings.TrimLeft(n, ".")
}

func (h *Hub) musicUpload(w http.ResponseWriter, r *http.Request) {
	_, dir, ok := h.uploadLib(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	name := cleanFileName(q.Get("name"))
	ext := strings.ToLower(filepath.Ext(name))
	l := h.lib(q.Get("lib"))
	if name == "" || !uploadOK(l.Kind, ext) {
		fail(w, 415, uploadWhat[l.Kind])
		return
	}
	f, err := os.CreateTemp(dir, ".hl-up-*")
	if err != nil {
		fail(w, 500, "The server can't save into this folder (check who owns it).")
		return
	}
	n, err := io.Copy(f, http.MaxBytesReader(w, r.Body, 100<<30))
	f.Close()
	want, _ := strconv.ParseInt(q.Get("size"), 10, 64)
	if err != nil || (want > 0 && want != n) {
		os.Remove(f.Name())
		fail(w, 400, "The upload didn't finish.")
		return
	}
	base := strings.TrimSuffix(name, filepath.Ext(name))
	dest := filepath.Join(dir, name)
	for k := 2; ; k++ {
		if _, err := os.Lstat(dest); errors.Is(err, os.ErrNotExist) {
			break
		}
		dest = filepath.Join(dir, base+" ("+strconv.Itoa(k)+")"+filepath.Ext(name))
	}
	if err := os.Rename(f.Name(), dest); err != nil {
		os.Remove(f.Name())
		fail(w, 500, "The server couldn't save it.")
		return
	}
	os.Chmod(dest, 0o644)
	jsonOut(w, 200, map[string]any{"ok": true, "name": filepath.Base(dest)})
}

func (h *Hub) musicMkdir(w http.ResponseWriter, r *http.Request) {
	_, dir, ok := h.uploadLib(w, r)
	if !ok {
		return
	}
	name := cleanFileName(r.URL.Query().Get("name"))
	if name == "" {
		fail(w, 400, "Give the folder a name.")
		return
	}
	if err := os.Mkdir(filepath.Join(dir, name), 0o755); err != nil && !errors.Is(err, os.ErrExist) {
		fail(w, 500, "The server couldn't make that folder.")
		return
	}
	jsonOut(w, 200, map[string]any{"ok": true})
}

var uploadWhat = map[string]string{
	"music":  "Only music files (and cover pictures) can go here.",
	"video":  "Only videos (and their subtitles and pictures) can go here.",
	"comics": "Only comics (cbz, cbr, cb7, pdf) and pictures can go here.",
	"books":  "Only ebooks (epub, pdf, txt) and cover pictures can go here.",
}

func uploadOK(kind, ext string) bool {
	if imageExt[ext] != "" {
		return true // covers and folder pictures
	}
	if kind == "video" && (ext == ".srt" || ext == ".vtt") {
		return true
	}
	return kindExt(kind)[ext] != ""
}
