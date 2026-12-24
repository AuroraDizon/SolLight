package main

// Where each person stopped in each video, kept on the server for their account, so it follows
// them from the PC to the tablet and survives clearing the app. One small file per account.

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"sync"
)

var watchMu sync.Mutex

type watchRec map[string]any

func (h *Hub) watchFile(u *User) string { return filepath.Join(h.dir, "watch", u.ID+".json") }

func (h *Hub) loadWatch(u *User) map[string]watchRec {
	m := map[string]watchRec{}
	if b, err := os.ReadFile(h.watchFile(u)); err == nil {
		json.Unmarshal(b, &m)
	}
	return m
}

func (h *Hub) watchLog(w http.ResponseWriter, r *http.Request, u *User) {
	watchMu.Lock()
	defer watchMu.Unlock()
	m := h.loadWatch(u)
	if r.Method != "POST" {
		jsonOut(w, 200, m)
		return
	}
	var recs []watchRec
	if readJSON(r, 256<<10, &recs) != nil {
		fail(w, 400, "Bad request")
		return
	}
	for _, rec := range recs {
		k, _ := rec["k"].(string)
		if k == "" || len(k) > 80 {
			continue
		}
		at, _ := rec["at"].(float64)
		if old, ok := m[k]; ok {
			if oat, _ := old["at"].(float64); oat > at {
				continue
			}
		}
		m[k] = rec
	}
	if len(m) > 1000 { // keep the newest
		type kv struct {
			k  string
			at float64
		}
		all := []kv{}
		for k, v := range m {
			at, _ := v["at"].(float64)
			all = append(all, kv{k, at})
		}
		sort.Slice(all, func(i, j int) bool { return all[i].at > all[j].at })
		for _, x := range all[1000:] {
			delete(m, x.k)
		}
	}
	b, _ := json.Marshal(m)
	os.MkdirAll(filepath.Dir(h.watchFile(u)), 0o700)
	if err := writeAtomic(h.watchFile(u), b); err != nil {
		fail(w, 500, "Couldn't save that.")
		return
	}
	jsonOut(w, 200, map[string]bool{"ok": true})
}
