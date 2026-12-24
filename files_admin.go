package main

/* Server files: a two-pane file manager in the app (like Total Commander or WinSCP) for folders on
   the server itself, made for tidying media libraries: quick renaming, batch rename with a preview,
   copy, move, upload, download, delete. Only for the server's admins, only when Admin › Features ›
   Server files is on, and only inside the folders an admin has added (Admin › Server files, kept in
   server-folders.json in the data folder). Every path is checked after following links, so nothing
   outside an added folder can be reached. The server can only change what its own account may. */

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

type fileRoot struct {
	Name  string `json:"name"`
	Path  string `json:"path"`
	Fixed bool   `json:"fixed,omitempty"` // from --files, can't be removed in the app
}

var fileRoots struct {
	sync.Mutex
	file  string
	fixed []fileRoot
	list  []fileRoot
}

func setupFileRoots(dir string, flags []string) {
	fileRoots.file = filepath.Join(dir, "server-folders.json")
	for _, f := range flags {
		name, p, ok := strings.Cut(f, "=")
		if !ok {
			name, p = filepath.Base(f), f
		}
		if p = filepath.Clean(strings.TrimSpace(p)); filepath.IsAbs(p) {
			fileRoots.fixed = append(fileRoots.fixed, fileRoot{Name: strings.TrimSpace(name), Path: p, Fixed: true})
		}
	}
	if b, err := os.ReadFile(fileRoots.file); err == nil {
		json.Unmarshal(b, &fileRoots.list)
	}
}

func allFileRoots() []fileRoot {
	fileRoots.Lock()
	defer fileRoots.Unlock()
	out := append([]fileRoot{}, fileRoots.fixed...)
	return append(out, fileRoots.list...)
}

func saveFileRootsLocked() error {
	b, _ := json.MarshalIndent(fileRoots.list, "", "  ")
	tmp := fileRoots.file + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, fileRoots.file)
}

// filesAllowed: the server's admins, while Server files is switched on (Admin › Features)
func filesAllowed(u *User) bool {
	acct.mu.Lock()
	defer acct.mu.Unlock()
	return u.manages() && acct.feature("serverFiles")
}

// what a manager may do in Server files: look, move, make folders, set covers (not rename, delete,
// copy, upload, or change which folders are offered)
var managerOps = map[string]bool{"mkdir": true, "move": true, "cover": true}

// fmPath turns (root number, path inside it) into a real path, refusing anything that escapes the
// root. With mustExist false the last part may be missing (a new name), but its folder must exist.
func fmPath(root int, rel string, mustExist bool) (string, fileRoot, error) {
	return fmPathIn(allFileRoots(), root, rel, mustExist)
}

func fmPathIn(roots []fileRoot, root int, rel string, mustExist bool) (string, fileRoot, error) {
	if root < 0 || root >= len(roots) {
		return "", fileRoot{}, errors.New("That folder isn't one you've picked.")
	}
	rt := roots[root]
	base, err := filepath.EvalSymlinks(rt.Path)
	if err != nil {
		return "", rt, fmt.Errorf("The server can't open %s (is it there, and may the server's account read it?)", rt.Path)
	}
	clean := path.Clean("/" + strings.ReplaceAll(rel, "\\", "/"))
	full := filepath.Join(base, filepath.FromSlash(clean))
	inside := func(p string) bool { return underDir(p, base) }
	real, err := filepath.EvalSymlinks(full)
	if err == nil {
		if !inside(real) {
			return "", rt, errors.New("That's outside the folder.")
		}
		return real, rt, nil
	}
	if mustExist || clean == "/" {
		return "", rt, errors.New("That isn't there any more.")
	}
	parent, err := filepath.EvalSymlinks(filepath.Dir(full))
	if err != nil || !inside(parent) {
		return "", rt, errors.New("That folder isn't there.")
	}
	return filepath.Join(parent, filepath.Base(full)), rt, nil
}

// onPC: the request is for the desktop app's own folders (This PC), not the server's.
func onPC(r *http.Request) bool { return strings.HasPrefix(r.URL.Path, "/api/local/") }

func who(r *http.Request) string {
	if onPC(r) {
		return "Windows"
	}
	return "The server"
}

// inUse: Windows refuses because another program has the file open (sharing/lock violation).
func inUse(err error) bool {
	var en syscall.Errno
	return runtime.GOOS == "windows" && errors.As(err, &en) && (en == 32 || en == 33)
}

// underDir: p is dir itself or somewhere inside it. A drive or disk root (D:\ or /) already ends
// in a separator, so one isn't added again (a whole drive like D: couldn't be opened).
func underDir(p, dir string) bool {
	if runtime.GOOS == "windows" {
		p, dir = strings.ToLower(p), strings.ToLower(dir)
	}
	if p == dir {
		return true
	}
	if !strings.HasSuffix(dir, string(filepath.Separator)) {
		dir += string(filepath.Separator)
	}
	return strings.HasPrefix(p, dir)
}

func okName(n string) bool {
	return n != "" && n != "." && n != ".." && !strings.ContainsAny(n, "/\\\x00") && len(n) <= 255
}

type fmEntry struct {
	Name string `json:"name"`
	Dir  bool   `json:"dir,omitempty"`
	Link bool   `json:"link,omitempty"`
	Size int64  `json:"size"`
	Mod  int64  `json:"mod"`
	Mode string `json:"mode"`
}

func (h *Hub) files(w http.ResponseWriter, r *http.Request, u *User, what string) {
	if !filesAllowed(u) {
		fail(w, 403, "Server files is only for the server's admins, and only while it's switched on in Admin › Features.")
		return
	}
	if !u.is("admin") && (what == "put" || (what == "roots" && r.Method == "POST")) {
		fail(w, 403, "Only the server's admins can do that.")
		return
	}
	if what == "roots" {
		h.filesRoots(w, r)
		return
	}
	filesIn(w, r, allFileRoots(), u.is("admin"), what)
}

/*
filesIn does list, get, put and op inside a set of folders: the server's (above), or, in the

	Windows app, the folders its owner shares from their own PC (pcfiles.go)
*/
func filesIn(w http.ResponseWriter, r *http.Request, roots []fileRoot, admin bool, what string) {
	fmPath := func(root int, rel string, mustExist bool) (string, fileRoot, error) {
		return fmPathIn(roots, root, rel, mustExist)
	}
	q := r.URL.Query()
	root, _ := strconv.Atoi(q.Get("root"))
	switch what {
	case "list":
		dir, _, err := fmPath(root, q.Get("path"), true)
		if err != nil {
			fail(w, 404, err.Error())
			return
		}
		if st, err := os.Stat(dir); err == nil && !st.IsDir() {
			fail(w, 400, "notdir")
			return
		}
		ents, err := os.ReadDir(dir)
		if err != nil {
			if errors.Is(err, fs.ErrPermission) {
				if onPC(r) {
					fail(w, 403, "Windows won't let Sol Light open this folder (it belongs to the system or another account).")
				} else {
					fail(w, 403, "The server's account isn't allowed to open this folder. See \"Server files\" in the guide to give it access.")
				}
			} else {
				fail(w, 500, who(r)+" couldn't open this folder: "+err.Error())
			}
			return
		}
		out := []fmEntry{}
		for _, e := range ents {
			if e.Name() == trashDirName { // the Trash is opened with its own button
				continue
			}
			fi, err := e.Info()
			if err != nil {
				continue
			}
			x := fmEntry{Name: e.Name(), Size: fi.Size(), Mod: fi.ModTime().Unix(), Mode: fi.Mode().Perm().String()}
			if fi.Mode()&fs.ModeSymlink != 0 {
				x.Link = true
				if st, err := os.Stat(filepath.Join(dir, e.Name())); err == nil {
					fi = st
					x.Size = st.Size()
				}
			}
			x.Dir = fi.IsDir()
			if x.Dir {
				x.Size = 0
			}
			out = append(out, x)
		}
		sort.Slice(out, func(i, j int) bool {
			if out[i].Dir != out[j].Dir {
				return out[i].Dir
			}
			return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
		})
		var free uint64
		free = diskFree(dir)
		write := false // can the server change things here? (Linux: often not, until --allow-write)
		if f, err := os.CreateTemp(dir, ".sl-check-*"); err == nil {
			f.Close()
			os.Remove(f.Name())
			write = true
		}
		jsonOut(w, 200, map[string]any{"entries": out, "free": free, "write": write, "abs": dir, "os": runtime.GOOS, "pc": onPC(r)})
	case "get":
		p, _, err := fmPath(root, q.Get("path"), true)
		if err != nil {
			fail(w, 404, err.Error())
			return
		}
		f, err := os.Open(p)
		if err != nil {
			fail(w, 403, who(r)+" isn't allowed to read that.")
			return
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil || st.IsDir() {
			fail(w, 400, "That's a folder.")
			return
		}
		name := filepath.Base(p)
		disp := "attachment"
		if q.Get("view") == "1" {
			disp = "inline"
		}
		w.Header().Set("Content-Disposition", disp+"; filename*=UTF-8''"+url.PathEscape(name))
		if ct := mime.TypeByExtension(filepath.Ext(name)); ct != "" && disp == "inline" {
			w.Header().Set("Content-Type", ct)
		} else {
			w.Header().Set("Content-Type", "application/octet-stream")
		}
		w.Header().Set("Content-Security-Policy", "sandbox")
		http.ServeContent(w, r, "", st.ModTime(), f)
	case "put":
		if r.Method != "POST" {
			fail(w, 405, "POST")
			return
		}
		dir, _, err := fmPath(root, q.Get("path"), true)
		if err != nil {
			fail(w, 404, err.Error())
			return
		}
		name := q.Get("name")
		if !okName(name) {
			fail(w, 400, "That file name won't work on the server.")
			return
		}
		dest := filepath.Join(dir, name)
		if st, err := os.Lstat(dest); err == nil {
			if st.IsDir() {
				fail(w, 409, "There's a folder called "+name+" here.")
				return
			}
			if q.Get("replace") != "1" {
				fail(w, 409, "exists")
				return
			}
		}
		f, err := os.CreateTemp(dir, ".sl-up-*")
		if err != nil {
			fail(w, 403, who(r)+" isn't allowed to save into this folder.")
			return
		}
		n, err := io.Copy(f, r.Body)
		f.Close()
		want, _ := strconv.ParseInt(q.Get("size"), 10, 64)
		if err != nil || (want > 0 && n != want) {
			os.Remove(f.Name())
			fail(w, 400, "The upload didn't finish.")
			return
		}
		os.Chmod(f.Name(), 0o644)
		if mt, _ := strconv.ParseInt(q.Get("mod"), 10, 64); mt > 0 {
			t := time.UnixMilli(mt)
			os.Chtimes(f.Name(), t, t)
		}
		if err := os.Rename(f.Name(), dest); err != nil {
			os.Remove(f.Name())
			fail(w, 500, who(r)+" couldn't save it.")
			return
		}
		jsonOut(w, 200, map[string]any{"ok": true})
	case "op":
		if r.Method != "POST" {
			fail(w, 405, "POST")
			return
		}
		filesOp(w, r, roots, admin)
	case "job", "cancel":
		xferJob(w, r, what)
	case "trash":
		if !admin {
			fail(w, 403, "Only the server's admins can do that.")
			return
		}
		if onPC(r) {
			pcTrash.serve(w, r)
		} else {
			hubTrash.serve(w, r)
		}
	default:
		fail(w, 404, "Not found")
	}
}

func (h *Hub) filesRoots(w http.ResponseWriter, r *http.Request) {
	if r.Method == "POST" {
		var b struct{ Action, Name, Path string }
		if readJSON(r, 8192, &b) != nil {
			fail(w, 400, "Bad request")
			return
		}
		p := filepath.Clean(strings.TrimSpace(b.Path))
		fileRoots.Lock()
		switch b.Action {
		case "add":
			if !filepath.IsAbs(p) {
				fileRoots.Unlock()
				fail(w, 400, "Type the folder's full path on the server, like /srv/media or D:\\Media.")
				return
			}
			if st, err := os.Stat(p); err != nil || !st.IsDir() {
				fileRoots.Unlock()
				if errors.Is(err, fs.ErrPermission) {
					fail(w, 400, "The server isn't allowed to open "+p+". See \"Server files\" in the guide.")
				} else {
					fail(w, 400, "There's no folder at "+p+" on the server. Make it first.")
				}
				return
			}
			name := trunc(strings.TrimSpace(b.Name), 40)
			if name == "" {
				name = filepath.Base(p)
			}
			for _, x := range append(fileRoots.fixed, fileRoots.list...) {
				if x.Path == p {
					fileRoots.Unlock()
					fail(w, 400, "That folder is already on the list.")
					return
				}
			}
			fileRoots.list = append(fileRoots.list, fileRoot{Name: name, Path: p})
		case "remove":
			out := fileRoots.list[:0]
			for _, x := range fileRoots.list {
				if x.Path != p {
					out = append(out, x)
				}
			}
			fileRoots.list = out
		default:
			fileRoots.Unlock()
			fail(w, 400, "Bad request")
			return
		}
		err := saveFileRootsLocked()
		fileRoots.Unlock()
		if err != nil {
			fail(w, 500, "The server couldn't save the list.")
			return
		}
	}
	type rootOut struct {
		fileRoot
		OK    bool   `json:"ok"`
		Write bool   `json:"write"`
		Why   string `json:"why,omitempty"`
	}
	out := []rootOut{}
	for _, x := range allFileRoots() {
		o := rootOut{fileRoot: x}
		if _, err := os.ReadDir(x.Path); err == nil {
			o.OK = true
			if f, err := os.CreateTemp(x.Path, ".sl-check-*"); err == nil {
				f.Close()
				os.Remove(f.Name())
				o.Write = true
			}
		} else if errors.Is(err, fs.ErrNotExist) {
			o.Why = "not there"
		} else {
			o.Why = "the server isn't allowed in"
		}
		out = append(out, o)
	}
	sugg := []map[string]string{}
	for _, l := range h.libList() {
		sugg = append(sugg, map[string]string{"name": l.Name, "path": l.root})
	}
	jsonOut(w, 200, map[string]any{"roots": out, "media": sugg})
}

func filesOp(w http.ResponseWriter, r *http.Request, roots []fileRoot, admin bool) {
	fmPath := func(root int, rel string, mustExist bool) (string, fileRoot, error) {
		return fmPathIn(roots, root, rel, mustExist)
	}
	var b struct {
		Action  string      `json:"action"`
		Root    int         `json:"root"`
		Path    string      `json:"path"`  // the folder the names are in
		Names   []string    `json:"names"` // what to act on
		Name    string      `json:"name"`  // mkdir / rename: the new name
		To      int         `json:"to"`    // copy / move: destination root
		ToPath  string      `json:"toPath"`
		Replace bool        `json:"replace"`
		Pairs   [][2]string `json:"pairs"`   // renames: many at once, [old, new]
		Job     bool        `json:"job"`     // copy / move: run as a job that can be stopped (answers {job: id})
		Forever bool        `json:"forever"` // delete: for good, not to the Trash (Sol Light's own clean-ups)
	}
	if readJSON(r, 1<<20, &b) != nil {
		fail(w, 400, "Bad request")
		return
	}
	if !admin && (!managerOps[b.Action] || b.Replace) {
		fail(w, 403, "Only the server's admins can do that (managers can move things and make folders).")
		return
	}
	dir, rt, err := fmPath(b.Root, b.Path, true)
	if err != nil {
		fail(w, 404, err.Error())
		return
	}
	for _, n := range b.Names {
		if !okName(n) || n == trashDirName {
			fail(w, 400, "Bad name")
			return
		}
	}
	permErr := func(err error, what string) {
		if errors.Is(err, fs.ErrPermission) {
			if onPC(r) {
				fail(w, 403, "Windows won't let Sol Light "+what+" here. This folder is protected by Windows; your own folders (Desktop, Documents, Videos, other drives) can be changed.")
			} else {
				fail(w, 403, "The server isn't allowed to "+what+" here.")
			}
		} else if inUse(err) {
			fail(w, 409, "A file here is open in another program. Close it and try again.")
		} else if errors.Is(err, fs.ErrExist) {
			fail(w, 409, "Something with that name is already there.")
		} else {
			fail(w, 500, who(r)+" couldn't "+what+": "+strings.TrimPrefix(err.Error(), dir))
		}
	}
	switch b.Action {
	case "cover": // a picture becomes the cover Watch shows: of its folder (Name "") or of one video beside it
		if len(b.Names) != 1 || imageExt[strings.ToLower(filepath.Ext(b.Names[0]))] == "" {
			fail(w, 400, "Pick one picture (.jpg, .png or .webp).")
			return
		}
		src, ext := b.Names[0], strings.ToLower(filepath.Ext(b.Names[0]))
		if ext == ".jpeg" {
			ext = ".jpg"
		}
		base := "poster" // the same names Watch › 🖼 uses
		if b.Name != "" {
			if !okName(b.Name) {
				fail(w, 400, "Bad name")
				return
			}
			if _, err := os.Stat(filepath.Join(dir, b.Name)); err != nil {
				fail(w, 404, "That video isn't there any more.")
				return
			}
			base = strings.TrimSuffix(b.Name, filepath.Ext(b.Name)) + "-poster"
		}
		to := base + ext
		if strings.EqualFold(to, src) {
			jsonOut(w, 200, map[string]any{"ok": true, "name": src})
			return
		}
		for _, x := range artExts { // the old one goes, but never the picture being used
			for _, n := range []string{base + x, base + strings.ToUpper(x)} {
				if !strings.EqualFold(n, src) {
					os.Remove(filepath.Join(dir, n))
				}
			}
		}
		in, err := os.Open(filepath.Join(dir, src))
		if err != nil {
			permErr(err, "read that picture")
			return
		}
		defer in.Close()
		out, err := os.OpenFile(filepath.Join(dir, to), os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
		if err != nil {
			permErr(err, "save the cover")
			return
		}
		_, err = io.Copy(out, in)
		if e := out.Close(); err == nil {
			err = e
		}
		if err != nil {
			os.Remove(filepath.Join(dir, to))
			permErr(err, "save the cover")
			return
		}
		jsonOut(w, 200, map[string]any{"ok": true, "name": to})
		return
	case "mkdir":
		if !okName(b.Name) {
			fail(w, 400, "That name won't work on the server.")
			return
		}
		if err := os.Mkdir(filepath.Join(dir, b.Name), 0o755); err != nil {
			permErr(err, "make a folder")
			return
		}
	case "newfile":
		if !okName(b.Name) {
			fail(w, 400, "That name won't work on the server.")
			return
		}
		f, err := os.OpenFile(filepath.Join(dir, b.Name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
		if err != nil {
			permErr(err, "make a file")
			return
		}
		f.Close()
	case "rename":
		if len(b.Names) != 1 || !okName(b.Name) {
			fail(w, 400, "That name won't work on the server.")
			return
		}
		to := filepath.Join(dir, b.Name)
		if _, err := os.Lstat(to); err == nil && !strings.EqualFold(b.Name, b.Names[0]) {
			fail(w, 409, "Something called "+b.Name+" is already there.")
			return
		}
		if err := os.Rename(filepath.Join(dir, b.Names[0]), to); err != nil {
			permErr(err, "rename that")
			return
		}
	case "renames":
		// rename many files in one go (batch rename). Checked first, then done in two steps
		// through hidden names so swapping names (a -> b, b -> a) works.
		olds, news := map[string]bool{}, map[string]bool{}
		for _, p := range b.Pairs {
			if !okName(p[0]) || !okName(p[1]) {
				fail(w, 400, "\""+p[1]+"\" won't work as a name on the server.")
				return
			}
			if news[strings.ToLower(p[1])] {
				fail(w, 409, "Two files would both be called "+p[1]+".")
				return
			}
			olds[p[0]], news[strings.ToLower(p[1])] = true, true
		}
		for _, p := range b.Pairs {
			if _, err := os.Lstat(filepath.Join(dir, p[0])); err != nil {
				fail(w, 404, p[0]+" isn't there any more.")
				return
			}
			if _, err := os.Lstat(filepath.Join(dir, p[1])); err == nil && !olds[p[1]] && !strings.EqualFold(p[0], p[1]) {
				fail(w, 409, "Something called "+p[1]+" is already there.")
				return
			}
		}
		tag := ".sl-ren-" + randHex(4) + "-"
		done := 0
		for i, p := range b.Pairs {
			if err := os.Rename(filepath.Join(dir, p[0]), filepath.Join(dir, tag+strconv.Itoa(i))); err != nil {
				for j := 0; j < done; j++ { // put back what was moved
					os.Rename(filepath.Join(dir, tag+strconv.Itoa(j)), filepath.Join(dir, b.Pairs[j][0]))
				}
				permErr(err, "rename "+p[0])
				return
			}
			done++
		}
		for i, p := range b.Pairs {
			os.Rename(filepath.Join(dir, tag+strconv.Itoa(i)), filepath.Join(dir, p[1]))
		}
	case "sniff": // what each file really is, for putting lost extensions back
		exts, why := sniffNames(dir, b.Names)
		jsonOut(w, 200, map[string]any{"exts": exts, "why": why})
		return
	case "delete":
		top, _ := filepath.EvalSymlinks(rt.Path)
		where := "trash"
		for _, n := range b.Names {
			full := filepath.Join(dir, n)
			if !b.Forever {
				if onPC(r) && recycleOK() { // the Windows app: the Recycle Bin
					if err := recycle(full); err == nil {
						where = "recycle"
						continue
					} else if _, e := os.Lstat(full); e != nil {
						continue
					} else {
						fail(w, 500, "Windows couldn't put "+n+" in the Recycle Bin: "+err.Error())
						return
					}
				}
				store := &hubTrash
				if onPC(r) {
					store = &pcTrash
				}
				if err := store.put(full, top, rt.Name); err == nil {
					continue
				} else if errors.Is(err, fs.ErrPermission) || inUse(err) {
					permErr(err, "delete "+n)
					return
				} else if b.Action == "delete" {
					fail(w, 409, "notrash:"+n)
					return
				}
			}
			if err := os.RemoveAll(full); err != nil {
				permErr(err, "delete "+n)
				return
			}
		}
		if !b.Forever {
			jsonOut(w, 200, map[string]any{"ok": true, "where": where})
			return
		}
	case "copy", "move":
		toRoot := b.To
		dest, _, err := fmPath(toRoot, b.ToPath, true)
		if err != nil {
			fail(w, 404, err.Error())
			return
		}
		// everything is checked before anything is copied
		for _, n := range b.Names {
			src, to := filepath.Join(dir, n), filepath.Join(dest, n)
			if src == to {
				fail(w, 400, "That's the same folder.")
				return
			}
			if underDir(to, src) {
				fail(w, 400, "A folder can't go inside itself.")
				return
			}
			if _, err := os.Lstat(src); err != nil {
				fail(w, 404, n+" isn't there any more.")
				return
			}
			if _, err := os.Lstat(to); err == nil && !b.Replace {
				fail(w, 409, "exists:"+n)
				return
			}
		}
		if b.Job { // runs on its own, with progress and a Stop button
			id, j := newXferJob()
			go func() {
				err := copyMoveNames(j, dir, dest, b.Names, b.Action == "move")
				finishXferJob(id, j, err)
			}()
			jsonOut(w, 200, map[string]any{"job": id})
			return
		}
		if err := copyMoveNames(&pcJob{}, dir, dest, b.Names, b.Action == "move"); err != nil {
			permErr(err, b.Action)
			return
		}
	default:
		fail(w, 400, "Bad request")
		return
	}
	jsonOut(w, 200, map[string]any{"ok": true})
}

/*
copying and moving that can be stopped part way without losing anything:
  - each item is copied to a hidden temporary name beside where it goes, and only takes its real
    name once it's complete; a stop or a failure takes the half-copy away again
  - something being replaced is only taken away once its replacement is complete
  - a moved item's original goes only after its copy is complete (and only that item's)
*/
func copyMoveNames(j *pcJob, dir, dest string, names []string, move bool) error {
	var total int64
	for _, n := range names {
		total += treeSize(filepath.Join(dir, n))
	}
	pcJobs.Lock()
	j.Total, j.Count = total, len(names)
	pcJobs.Unlock()
	for _, n := range names {
		if j.cancelled() {
			return errStopped
		}
		src, to := filepath.Join(dir, n), filepath.Join(dest, n)
		j.set(n)
		_, had := os.Lstat(to)
		exists := had == nil
		if move && !exists { // same disk: a rename, nothing copied
			if err := os.Rename(src, to); err == nil {
				pcJobs.Lock()
				j.Bytes += treeSizeDone(to)
				pcJobs.Unlock()
				j.next()
				continue
			}
		}
		tmp := filepath.Join(dest, ".sl-copy-"+randHex(4)+"-"+n)
		if move && exists {
			if err := os.Rename(src, tmp); err != nil {
				tmp = filepath.Join(dest, ".sl-copy-"+randHex(4)+"-"+n)
				if err := fmCopy(src, tmp, j); err != nil {
					os.RemoveAll(tmp)
					return err
				}
			}
		} else if err := fmCopy(src, tmp, j); err != nil {
			os.RemoveAll(tmp)
			return err
		}
		if exists { // the old one steps aside, the new one takes its name, then the old one goes
			old := filepath.Join(dest, ".sl-old-"+randHex(4)+"-"+n)
			if err := os.Rename(to, old); err != nil {
				os.RemoveAll(tmp)
				return err
			}
			if err := os.Rename(tmp, to); err != nil {
				os.Rename(old, to)
				os.RemoveAll(tmp)
				return err
			}
			os.RemoveAll(old)
		} else if err := os.Rename(tmp, to); err != nil {
			os.RemoveAll(tmp)
			return err
		}
		if move {
			if _, err := os.Lstat(src); err == nil {
				if err := os.RemoveAll(src); err != nil {
					return fmt.Errorf("copied %s, but couldn't remove the old one: %v", n, err)
				}
			}
		}
		j.next()
	}
	return nil
}

var errStopped = errors.New("stopped")

func treeSize(p string) int64 {
	var n int64
	filepath.WalkDir(p, func(_ string, e fs.DirEntry, err error) error {
		if err == nil && e.Type().IsRegular() {
			if fi, err := e.Info(); err == nil {
				n += fi.Size()
			}
		}
		return nil
	})
	return n
}
func treeSizeDone(p string) int64 { return treeSize(p) }

func newXferJob() (string, *pcJob) {
	id, j := randHex(8), &pcJob{}
	pcJobs.Lock()
	pcJobs.m[id] = j
	pcJobs.Unlock()
	return id, j
}

func finishXferJob(id string, j *pcJob, err error) {
	pcJobs.Lock()
	j.Done = true
	if err != nil {
		if j.cancel && (errors.Is(err, errStopped) || strings.Contains(err.Error(), "stopped")) {
			j.Stopped = true
		} else {
			j.Err = err.Error()
		}
	}
	pcJobs.Unlock()
	time.AfterFunc(10*time.Minute, func() { pcJobs.Lock(); delete(pcJobs.m, id); pcJobs.Unlock() })
}

// xferJob: GET job?id= (progress), POST cancel?id= (stop it)
func xferJob(w http.ResponseWriter, r *http.Request, what string) {
	id := r.URL.Query().Get("id")
	pcJobs.Lock()
	j := pcJobs.m[id]
	var out map[string]any
	if j != nil {
		if what == "cancel" {
			j.cancel = true
		}
		out = map[string]any{"done": j.Done, "error": j.Err, "stopped": j.Stopped, "status": j.Status, "bytes": j.Bytes, "total": j.Total, "file": j.File, "n": j.N, "count": j.Count}
	}
	pcJobs.Unlock()
	if out == nil {
		fail(w, 404, "No such job.")
		return
	}
	jsonOut(w, 200, out)
}

// fmCopy copies a file or a whole folder (links are copied as links); j counts the bytes and can stop it
func fmCopy(src, dst string, j *pcJob) error {
	st, err := os.Lstat(src)
	if err != nil {
		return err
	}
	switch {
	case st.Mode()&fs.ModeSymlink != 0:
		t, err := os.Readlink(src)
		if err != nil {
			return err
		}
		return os.Symlink(t, dst)
	case st.IsDir():
		if err := os.Mkdir(dst, st.Mode().Perm()|0o700); err != nil {
			return err
		}
		ents, err := os.ReadDir(src)
		if err != nil {
			return err
		}
		for _, e := range ents {
			if err := fmCopy(filepath.Join(src, e.Name()), filepath.Join(dst, e.Name()), j); err != nil {
				return err
			}
		}
		return nil
	case st.Mode().IsRegular():
		in, err := os.Open(src)
		if err != nil {
			return err
		}
		defer in.Close()
		out, err := os.OpenFile(dst, os.O_CREATE|os.O_EXCL|os.O_WRONLY, st.Mode().Perm())
		if err != nil {
			return err
		}
		if _, err := io.Copy(out, &countReader{r: in, j: j}); err != nil {
			out.Close()
			return err
		}
		if err := out.Close(); err != nil {
			return err
		}
		os.Chtimes(dst, st.ModTime(), st.ModTime())
		return nil
	}
	return nil // sockets, devices: skipped
}
