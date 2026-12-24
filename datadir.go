package main

// Choosing where the server keeps its data, from Admin › Server. The data can't move while the
// server is using it, so the admin picks a folder, and the move happens the next time the server
// starts: it copies everything there, leaves a note in the old folder (which then becomes a backup
// the admin can delete), and from then on starts from the new folder. --data always wins.

import (
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

const (
	pointerFile = "data-folder.txt" // in the default folder: where the data really is
	pendingFile = "move-to.txt"     // in the current folder: move there at the next start
	movedNote   = "MOVED - read me.txt"
)

var (
	dataFromFlag bool   // --data was given: the admin panel can't change it
	defaultData  string // where the data is when nothing says otherwise
	activeData   string // where it is now
)

// resolveDataDir: where to keep data this time, doing a pending move first.
func resolveDataDir(def string) string {
	defaultData = def
	dir := def
	if b, err := os.ReadFile(filepath.Join(def, pointerFile)); err == nil {
		if p := strings.TrimSpace(string(b)); p != "" {
			if st, err := os.Stat(p); err == nil && st.IsDir() {
				dir = p
			} else {
				log.Printf("data: %s says the data is in %s, but that folder can't be opened (is the drive plugged in?). Using %s for now.", pointerFile, p, def)
			}
		}
	}
	if b, err := os.ReadFile(filepath.Join(dir, pendingFile)); err == nil {
		to := strings.TrimSpace(string(b))
		os.Remove(filepath.Join(dir, pendingFile))
		if to != "" && to != dir {
			log.Printf("data: moving the server's data from %s to %s…", dir, to)
			if err := copyTree(dir, to); err != nil {
				log.Printf("data: couldn't move it (%v). Carrying on from %s.", err, dir)
			} else {
				os.MkdirAll(def, 0o700)
				if err := writeAtomic(filepath.Join(def, pointerFile), []byte(to+"\n")); err != nil {
					log.Printf("data: copied, but couldn't note the new place (%v). Carrying on from %s.", err, dir)
				} else {
					os.WriteFile(filepath.Join(dir, movedNote), []byte("Sol Light's server data moved to:\r\n"+to+"\r\n\r\nThis folder is the old copy. Once the server is working from the new place, you can delete everything here except "+pointerFile+" (if there is one).\r\n"), 0o600)
					log.Printf("data: moved. The old copy in %s can be deleted once everything looks right.", dir)
					dir = to
				}
			}
		}
	}
	activeData = dir
	return dir
}

// copyTree copies the data folder, leaving out what's only a cache or a note about moving.
func copyTree(from, to string) error {
	if err := os.MkdirAll(to, 0o700); err != nil {
		return err
	}
	return filepath.Walk(from, func(p string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(from, p)
		if rel == "." {
			return nil
		}
		top := strings.Split(filepath.ToSlash(rel), "/")[0]
		if top == "cache" || top == pointerFile || top == pendingFile || top == movedNote {
			if info.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		dst := filepath.Join(to, rel)
		if info.IsDir() {
			return os.MkdirAll(dst, 0o700)
		}
		if !info.Mode().IsRegular() {
			return nil
		}
		in, err := os.Open(p)
		if err != nil {
			return err
		}
		defer in.Close()
		out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
		if err != nil {
			return err
		}
		if _, err := io.Copy(out, in); err != nil {
			out.Close()
			return err
		}
		if err := out.Close(); err != nil {
			return err
		}
		return os.Chtimes(dst, info.ModTime(), info.ModTime())
	})
}

func checkNewDataDir(p string) (string, error) {
	p = strings.TrimSpace(strings.Trim(strings.TrimSpace(p), `"`))
	abs, err := filepath.Abs(p)
	if err != nil || p == "" {
		return "", errors.New("That isn't a folder path.")
	}
	cur, _ := filepath.Abs(activeData)
	if abs == cur {
		return "", errors.New("The data is already there.")
	}
	if rel, err := filepath.Rel(cur, abs); err == nil && !strings.HasPrefix(rel, "..") {
		return "", errors.New("Pick a folder outside the current data folder.")
	}
	if err := os.MkdirAll(abs, 0o700); err != nil {
		return "", errors.New("The server can't make that folder: " + err.Error())
	}
	ents, _ := os.ReadDir(abs)
	for _, e := range ents {
		if !strings.HasPrefix(e.Name(), ".") && e.Name() != "desktop.ini" {
			return "", errors.New("Pick an empty folder (or one that doesn't exist yet), so nothing in it gets mixed up with the server's data.")
		}
	}
	test := filepath.Join(abs, ".sollight-test")
	if err := os.WriteFile(test, []byte("ok"), 0o600); err != nil {
		return "", errors.New("The server isn't allowed to write in that folder.")
	}
	os.Remove(test)
	return abs, nil
}

// adminDataDir handles /hub/admin/datadir: see where the data is, or set where it should move.
func (h *Hub) adminDataDir(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Action, Path string
	}
	if r.Method == "POST" && readJSON(r, 8<<10, &b) != nil {
		fail(w, 400, "Bad request")
		return
	}
	pending := func() string {
		x, _ := os.ReadFile(filepath.Join(activeData, pendingFile))
		return strings.TrimSpace(string(x))
	}
	switch b.Action {
	case "move":
		if dataFromFlag {
			fail(w, 400, "This server was started with --data, so change that option instead.")
			return
		}
		to, err := checkNewDataDir(b.Path)
		if err != nil {
			fail(w, 400, err.Error())
			return
		}
		if err := writeAtomic(filepath.Join(activeData, pendingFile), []byte(to+"\n")); err != nil {
			fail(w, 500, "Couldn't note the move: "+err.Error())
			return
		}
	case "cancel":
		os.Remove(filepath.Join(activeData, pendingFile))
	case "", "state":
	default:
		fail(w, 400, "Bad request")
		return
	}
	jsonOut(w, 200, map[string]any{"current": activeData, "default": defaultData, "fromFlag": dataFromFlag, "pending": pending()})
}
