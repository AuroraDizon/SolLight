package main

/* Bug reports: someone presses "Report a bug" (or the app offers it after an error), looks over
   what will be sent, and sends it to this server. Nothing goes anywhere else. Only admins can read
   them, in Admin › Bug reports.

   Each report is <data>/bugs/<id>.json, with its screenshot beside it as <id>.jpg. A report
   marked Fixed is deleted by itself 30 days later. */

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

type BugReport struct {
	ID      string            `json:"id"`
	User    string            `json:"user"`
	Name    string            `json:"name"`
	At      int64             `json:"at"`
	Status  string            `json:"status"` // new | looking | fixed | wontfix
	FixedAt int64             `json:"fixedAt,omitempty"`
	Text    string            `json:"text,omitempty"`
	Error   string            `json:"error,omitempty"`
	Logs    string            `json:"logs,omitempty"`
	Context map[string]string `json:"context,omitempty"`
	Shot    bool              `json:"shot,omitempty"`
}

var bugs = struct {
	sync.Mutex
	dir string
}{}

var bugID = regexp.MustCompile(`^[a-f0-9]{12}$`)

func bugPath(id, ext string) string { return filepath.Join(bugs.dir, id+ext) }

func loadBugs() []*BugReport {
	out := []*BugReport{}
	ents, _ := os.ReadDir(bugs.dir)
	for _, e := range ents {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		b, err := os.ReadFile(filepath.Join(bugs.dir, e.Name()))
		var r BugReport
		if err != nil || json.Unmarshal(b, &r) != nil || !bugID.MatchString(r.ID) {
			continue
		}
		// fixed a month ago: tidy it away
		if r.Status == "fixed" && r.FixedAt > 0 && time.Since(time.Unix(r.FixedAt, 0)) > 30*24*time.Hour {
			os.Remove(bugPath(r.ID, ".json"))
			os.Remove(bugPath(r.ID, ".jpg"))
			continue
		}
		out = append(out, &r)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At > out[j].At })
	return out
}

func saveBug(r *BugReport) error {
	b, _ := json.MarshalIndent(r, "", " ")
	tmp := bugPath(r.ID, ".json.tmp")
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, bugPath(r.ID, ".json"))
}

// /hub/bugs (POST: send one) and /hub/bugs/* (admins: list, shot, set, delete, count)
func (h *Hub) bugReports(w http.ResponseWriter, r *http.Request, u *User, what string) {
	bugs.Lock()
	defer bugs.Unlock()
	if bugs.dir == "" {
		fail(w, 500, "Bug reports aren't set up on this server.")
		return
	}
	os.MkdirAll(bugs.dir, 0o700)
	if what == "" && r.Method == "POST" {
		var b struct {
			Text, Error, Logs, Shot string
			Context                 map[string]string
		}
		if err := readJSON(r, 16<<20, &b); err != nil {
			fail(w, 400, "That report was too big or broken.")
			return
		}
		if strings.TrimSpace(b.Text+b.Error+b.Logs) == "" && b.Shot == "" && len(b.Context) == 0 {
			fail(w, 400, "There's nothing in this report.")
			return
		}
		rep := &BugReport{ID: randHex(6), User: u.ID, Name: u.Display, At: time.Now().Unix(), Status: "new",
			Text: trunc(b.Text, 5000), Error: trunc(b.Error, 20000), Logs: trunc(b.Logs, 200000)}
		if len(b.Context) > 0 {
			rep.Context = map[string]string{}
			for k, v := range b.Context {
				if len(rep.Context) < 40 {
					rep.Context[trunc(k, 40)] = trunc(v, 300)
				}
			}
		}
		if b.Shot != "" { // a JPEG data: URL of the app window
			data, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(b.Shot, "data:image/jpeg;base64,"))
			if err != nil || !bytes.HasPrefix(data, []byte{0xFF, 0xD8, 0xFF}) {
				fail(w, 400, "The screenshot didn't come through.")
				return
			}
			if os.WriteFile(bugPath(rep.ID, ".jpg"), data, 0o600) == nil {
				rep.Shot = true
			}
		}
		if err := saveBug(rep); err != nil {
			fail(w, 500, "The server couldn't save the report.")
			return
		}
		jsonOut(w, 200, map[string]any{"ok": true, "id": rep.ID})
		return
	}
	if !u.is("admin") {
		fail(w, 403, "Only the server's admins can read bug reports.")
		return
	}
	q := r.URL.Query()
	switch what {
	case "count":
		n := 0
		for _, b := range loadBugs() {
			if b.Status == "new" {
				n++
			}
		}
		jsonOut(w, 200, map[string]int{"new": n})
	case "list":
		jsonOut(w, 200, map[string]any{"reports": loadBugs()})
	case "shot":
		id := q.Get("id")
		if !bugID.MatchString(id) {
			fail(w, 404, "Not found.")
			return
		}
		w.Header().Set("Cache-Control", "private, max-age=3600")
		w.Header().Set("Content-Type", "image/jpeg")
		http.ServeFile(w, r, bugPath(id, ".jpg"))
	case "set", "delete":
		var b struct{ ID, Status string }
		if readJSON(r, 4096, &b) != nil || !bugID.MatchString(b.ID) {
			fail(w, 400, "Which report?")
			return
		}
		if what == "delete" {
			os.Remove(bugPath(b.ID, ".jpg"))
			if err := os.Remove(bugPath(b.ID, ".json")); err != nil && !os.IsNotExist(err) {
				fail(w, 500, "Couldn't delete it.")
				return
			}
			jsonOut(w, 200, map[string]bool{"ok": true})
			return
		}
		data, err := os.ReadFile(bugPath(b.ID, ".json"))
		var rep BugReport
		if err != nil || json.Unmarshal(data, &rep) != nil {
			fail(w, 404, "That report isn't there any more.")
			return
		}
		switch b.Status {
		case "new", "looking", "fixed", "wontfix":
		default:
			fail(w, 400, "Unknown status.")
			return
		}
		rep.Status = b.Status
		rep.FixedAt = 0
		if b.Status == "fixed" {
			rep.FixedAt = time.Now().Unix()
		}
		if err := saveBug(&rep); err != nil {
			fail(w, 500, "Couldn't save that.")
			return
		}
		jsonOut(w, 200, map[string]bool{"ok": true})
	default:
		fail(w, 404, "Not found.")
	}
}
