package main

// Trash for Server files: a deleted file or folder is moved aside instead of removed, and can be put
// back for 30 days (Admin › Server files › 🗑 Trash). It stays on the same drive, in a hidden
// ".sollight-trash" folder at the top of the folder it was deleted from (or beside it, when that top
// folder is on another drive), so deleting even a huge folder is instant. The list of what's in the
// trash is kept in the data folder (trash.json). After 30 days things are removed for good.
//
// In the Windows app, deletes in "This PC" folders go to the Windows Recycle Bin instead
// (trash_windows.go); other systems' apps use a trash like the server's.

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const trashDirName = ".sollight-trash"
const trashKeep = 30 * 24 * time.Hour

type trashItem struct {
	ID     string `json:"id"`
	Name   string `json:"name"` // what it was called
	From   string `json:"from"` // the folder it was in (full path)
	Root   string `json:"root"` // the name of the Server files folder it was in
	Held   string `json:"held"` // where it waits now (full path)
	Dir    bool   `json:"dir,omitempty"`
	Size   int64  `json:"size"`
	At     int64  `json:"at"`
	Expire int64  `json:"expire"`
}

type trashStore struct {
	mu    sync.Mutex
	file  string
	items []trashItem
	read  bool
}

var hubTrash, pcTrash trashStore

func (t *trashStore) loadLocked() {
	if t.read {
		return
	}
	t.read = true
	if b, err := os.ReadFile(t.file); err == nil {
		json.Unmarshal(b, &t.items)
	}
}

func (t *trashStore) saveLocked() {
	if t.file == "" {
		return
	}
	b, _ := json.MarshalIndent(t.items, "", " ")
	os.MkdirAll(filepath.Dir(t.file), 0o700)
	writeAtomic(t.file, b)
}

// put moves one thing into the trash. top: the Server files folder it's in (its trash lives there).
func (t *trashStore) put(full, top, rootName string) error {
	st, err := os.Lstat(full)
	if err != nil {
		return err
	}
	if t.file == "" {
		return errors.New("no trash here")
	}
	id := randHex(8)
	size := st.Size()
	if st.IsDir() {
		size = treeSize(full)
	}
	var held string
	for _, base := range []string{top, filepath.Dir(full)} {
		bin := filepath.Join(base, trashDirName, id)
		if err := os.MkdirAll(bin, 0o700); err != nil {
			continue
		}
		hideTrashDir(filepath.Join(base, trashDirName))
		if err := os.Rename(full, filepath.Join(bin, st.Name())); err != nil {
			os.Remove(bin)
			continue
		}
		held = filepath.Join(bin, st.Name())
		break
	}
	if held == "" {
		return errors.New("couldn't move it to the Trash")
	}
	now := time.Now()
	t.mu.Lock()
	defer t.mu.Unlock()
	t.loadLocked()
	t.items = append(t.items, trashItem{ID: id, Name: st.Name(), From: filepath.Dir(full), Root: rootName, Held: held, Dir: st.IsDir(), Size: size, At: now.Unix(), Expire: now.Add(trashKeep).Unix()})
	t.saveLocked()
	return nil
}

// prune removes what has been in the trash for 30 days, and forgets things that vanished from it
func (t *trashStore) prune() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.loadLocked()
	now := time.Now().Unix()
	keep := t.items[:0]
	changed := false
	for _, x := range t.items {
		if _, err := os.Lstat(x.Held); err != nil {
			changed = true
			continue
		}
		if x.Expire <= now {
			if err := t.removeLocked(x); err != nil {
				log.Printf("trash: couldn't remove %s: %v", x.Held, err)
				keep = append(keep, x)
				continue
			}
			changed = true
			continue
		}
		keep = append(keep, x)
	}
	t.items = keep
	if changed {
		t.saveLocked()
	}
}

func (t *trashStore) removeLocked(x trashItem) error {
	if err := os.RemoveAll(x.Held); err != nil {
		return err
	}
	bin := filepath.Dir(x.Held)
	os.Remove(bin)
	os.Remove(filepath.Dir(bin)) // the .sollight-trash folder, once empty
	return nil
}

// free: a name in dir that isn't taken (name, then "name (restored)", "name (restored 2)", ...)
func freeName(dir, name string) string {
	if _, err := os.Lstat(filepath.Join(dir, name)); err != nil {
		return name
	}
	ext := filepath.Ext(name)
	base := strings.TrimSuffix(name, ext)
	for i := 1; ; i++ {
		n := base + " (restored)" + ext
		if i > 1 {
			n = fmt.Sprintf("%s (restored %d)%s", base, i, ext)
		}
		if _, err := os.Lstat(filepath.Join(dir, n)); err != nil {
			return n
		}
	}
}

// serve: GET lists the trash; POST {action: restore|delete|empty, ids}
func (t *trashStore) serve(w http.ResponseWriter, r *http.Request) {
	if t.file == "" {
		fail(w, 404, "There's no trash here.")
		return
	}
	t.prune()
	if r.Method == "GET" {
		t.mu.Lock()
		list := append([]trashItem{}, t.items...)
		t.mu.Unlock()
		sort.Slice(list, func(i, j int) bool { return list[i].At > list[j].At })
		var total int64
		for _, x := range list {
			total += x.Size
		}
		jsonOut(w, 200, map[string]any{"items": list, "total": total, "days": int(trashKeep.Hours() / 24)})
		return
	}
	var b struct {
		Action string   `json:"action"`
		IDs    []string `json:"ids"`
	}
	if readJSON(r, 1<<20, &b) != nil {
		fail(w, 400, "Bad request")
		return
	}
	want := map[string]bool{}
	for _, id := range b.IDs {
		want[id] = true
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	keep := t.items[:0]
	var done, failed []string
	for _, x := range t.items {
		if !(b.Action == "empty" || want[x.ID]) {
			keep = append(keep, x)
			continue
		}
		switch b.Action {
		case "restore":
			if err := os.MkdirAll(x.From, 0o755); err != nil {
				failed = append(failed, x.Name+": "+err.Error())
				keep = append(keep, x)
				continue
			}
			n := freeName(x.From, x.Name)
			if err := os.Rename(x.Held, filepath.Join(x.From, n)); err != nil {
				failed = append(failed, x.Name+": "+err.Error())
				keep = append(keep, x)
				continue
			}
			bin := filepath.Dir(x.Held)
			os.Remove(bin)
			os.Remove(filepath.Dir(bin))
			done = append(done, n)
		case "delete", "empty":
			if err := t.removeLocked(x); err != nil {
				failed = append(failed, x.Name+": "+err.Error())
				keep = append(keep, x)
				continue
			}
			done = append(done, x.Name)
		default:
			keep = append(keep, x)
		}
	}
	t.items = keep
	t.saveLocked()
	jsonOut(w, 200, map[string]any{"ok": len(failed) == 0, "done": done, "failed": failed})
}

// trashLoop: once a day, things past their 30 days go
func (t *trashStore) loop() {
	for {
		t.prune()
		time.Sleep(6 * time.Hour)
	}
}
