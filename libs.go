package main

// Media libraries the admin adds from the admin panel (Admin › Media). They are kept in
// accounts.json and come after the ones given with --video, --music, --comics and --books.

import (
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
)

type LibSetting struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Kind   string `json:"kind"` // video | music | comics | books
	Path   string `json:"path"`
	Upload bool   `json:"upload"`
}

var (
	libMu   sync.RWMutex
	flagLib []*mediaLib // from the command line
)

var libKinds = map[string]bool{"video": true, "music": true, "comics": true, "books": true}

// libList: every library this server shares right now.
func (h *Hub) libList() []*mediaLib {
	libMu.RLock()
	defer libMu.RUnlock()
	return h.libs
}

// rebuildLibs puts the command-line libraries and the admin's ones together. Call with acct.mu held.
func (h *Hub) rebuildLibs() {
	out := append([]*mediaLib{}, flagLib...)
	for _, s := range acct.d.Libraries {
		l := &mediaLib{ID: s.ID, Name: s.Name, Kind: s.Kind, Upload: s.Upload, root: s.Path}
		if st, err := os.Stat(s.Path); err != nil || !st.IsDir() {
			continue // folder gone or drive not plugged in: hidden until it's back
		}
		out = append(out, l)
	}
	libMu.Lock()
	h.libs = out
	libMu.Unlock()
}

func cleanLibPath(p string) (string, string) {
	p = strings.TrimSpace(strings.Trim(strings.TrimSpace(p), `"`))
	if p == "" {
		return "", "Choose a folder."
	}
	abs, err := filepath.Abs(p)
	if err != nil {
		return "", "That isn't a folder path."
	}
	st, err := os.Stat(abs)
	if err != nil || !st.IsDir() {
		return "", "The server can't open the folder " + abs + ". Check that it exists and that the server may read it."
	}
	return abs, ""
}

// adminLibs handles /hub/admin/libs: list, add, edit, remove, browse. Call with acct.mu held.
func (h *Hub) adminLibs(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Action, ID, Name, Kind, Path string
		Upload                       bool
	}
	if readJSON(r, 16<<10, &b) != nil {
		fail(w, 400, "Bad request")
		return
	}
	find := func() *LibSetting {
		for _, s := range acct.d.Libraries {
			if s.ID == b.ID {
				return s
			}
		}
		return nil
	}
	switch b.Action {
	case "browse":
		jsonOut(w, 200, browseDirs(b.Path))
		return
	case "add":
		if !libKinds[b.Kind] {
			fail(w, 400, "Pick what kind of library this is.")
			return
		}
		p, msg := cleanLibPath(b.Path)
		if msg != "" {
			fail(w, 400, msg)
			return
		}
		name := trunc(strings.TrimSpace(b.Name), 60)
		if name == "" {
			name = filepath.Base(p)
		}
		acct.d.Libraries = append(acct.d.Libraries, &LibSetting{ID: "m" + randHex(4), Name: name, Kind: b.Kind, Path: p, Upload: b.Upload})
	case "edit":
		s := find()
		if s == nil {
			fail(w, 404, "That library is gone, or was set when the server started.")
			return
		}
		if n := trunc(strings.TrimSpace(b.Name), 60); n != "" {
			s.Name = n
		}
		if b.Path != "" && b.Path != s.Path {
			p, msg := cleanLibPath(b.Path)
			if msg != "" {
				fail(w, 400, msg)
				return
			}
			s.Path = p
		}
		if libKinds[b.Kind] {
			s.Kind = b.Kind
		}
		s.Upload = b.Upload
	case "remove":
		keep := acct.d.Libraries[:0]
		for _, s := range acct.d.Libraries {
			if s.ID != b.ID {
				keep = append(keep, s)
			}
		}
		acct.d.Libraries = keep
	case "list":
	default:
		fail(w, 400, "Bad request")
		return
	}
	if b.Action != "list" {
		acct.dirty = true
		acct.saveLocked()
		h.rebuildLibs()
	}
	jsonOut(w, 200, h.libState())
}

// libState: what the admin panel shows. Call with acct.mu held.
func (h *Hub) libState() map[string]any {
	fixed := []map[string]any{}
	for _, l := range flagLib {
		fixed = append(fixed, map[string]any{"id": l.ID, "name": l.Name, "kind": l.Kind, "path": l.root, "upload": l.Upload})
	}
	added := []map[string]any{}
	for _, s := range acct.d.Libraries {
		st, err := os.Stat(s.Path)
		added = append(added, map[string]any{"id": s.ID, "name": s.Name, "kind": s.Kind, "path": s.Path, "upload": s.Upload, "missing": err != nil || !st.IsDir()})
	}
	return map[string]any{"fixed": fixed, "added": added, "sep": string(filepath.Separator), "ffmpeg": haveTool("ffmpeg") && haveTool("ffprobe"), "os": runtime.GOOS}
}

// browseDirs lists the folders inside p, so the admin can pick one. Empty p: the drives on
// Windows, / elsewhere.
func browseDirs(p string) map[string]any {
	p = strings.TrimSpace(p)
	if p == "" && runtime.GOOS == "windows" {
		drives := []string{}
		for c := 'A'; c <= 'Z'; c++ {
			d := string(c) + `:\`
			if _, err := os.Stat(d); err == nil {
				drives = append(drives, d)
			}
		}
		return map[string]any{"path": "", "parent": "", "dirs": drives}
	}
	if p == "" {
		p = "/"
	}
	abs, err := filepath.Abs(p)
	if err != nil {
		return map[string]any{"path": p, "error": "That isn't a folder path."}
	}
	ents, err := os.ReadDir(abs)
	if err != nil {
		return map[string]any{"path": abs, "error": "The server can't open this folder."}
	}
	dirs := []string{}
	for _, e := range ents {
		if strings.HasPrefix(e.Name(), ".") || strings.HasPrefix(e.Name(), "$") {
			continue
		}
		if e.IsDir() {
			dirs = append(dirs, filepath.Join(abs, e.Name()))
		} else if e.Type()&os.ModeSymlink != 0 {
			if st, err := os.Stat(filepath.Join(abs, e.Name())); err == nil && st.IsDir() {
				dirs = append(dirs, filepath.Join(abs, e.Name()))
			}
		}
	}
	sort.Slice(dirs, func(i, j int) bool { return strings.ToLower(dirs[i]) < strings.ToLower(dirs[j]) })
	parent := filepath.Dir(abs)
	if parent == abs {
		parent = ""
		if runtime.GOOS != "windows" {
			parent = "-" // already at the top
		}
	}
	return map[string]any{"path": abs, "parent": parent, "dirs": dirs}
}
