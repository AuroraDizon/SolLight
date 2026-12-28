package main

// What was deleted in Server files, before that moved to Jupitoria (our app for files): it waits 30
// days in hidden ".sollight-trash" folders, listed in trash.json, and then goes for good.

import (
	"encoding/json"
	"log"
	"os"
	"path/filepath"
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

var hubTrash trashStore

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

// trashLoop: once a day, things past their 30 days go
func (t *trashStore) loop() {
	for {
		t.prune()
		time.Sleep(6 * time.Hour)
	}
}
