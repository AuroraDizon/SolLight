package main

/* Auto-pruning and the update check.

   Pictures and files sent in chat can be cleared off the server after a number of days (set
   in the admin panel; 0 keeps them). The app marks each upload with what it is when it sends
   it (X-Blob-Kind: chat-image or chat-file); anything else (notebook pictures, profile
   pictures, forum posts) is never pruned. The server can't look inside a file in Sol Light
   Locked, so this mark is all it goes by. */

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

func (h *Hub) blobBytes() int64 {
	var n int64
	filepath.Walk(filepath.Join(h.dir, "rooms"), func(p string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() && (filepath.Base(filepath.Dir(p)) == "blobs" || filepath.Base(filepath.Dir(filepath.Dir(p))) == "blobs") {
			n += info.Size()
		}
		return nil
	})
	return n
}

func blobKind(r *http.Request) string {
	switch k := r.Header.Get("X-Blob-Kind"); k {
	case "chat-image", "chat-file":
		return k
	}
	return ""
}

// prune removes chat pictures older than imgDays and chat files older than fileDays.
func (h *Hub) prune(imgDays, fileDays int) int {
	if imgDays <= 0 && fileDays <= 0 {
		return 0
	}
	n := 0
	now := time.Now()
	filepath.Walk(filepath.Join(h.dir, "rooms"), func(p string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() || !strings.HasSuffix(p, ".kind") {
			return nil
		}
		b, _ := os.ReadFile(p)
		days := 0
		switch strings.TrimSpace(string(b)) {
		case "chat-image":
			days = imgDays
		case "chat-file":
			days = fileDays
		}
		if days > 0 && now.Sub(info.ModTime()) > time.Duration(days)*24*time.Hour {
			os.Remove(strings.TrimSuffix(p, ".kind"))
			os.RemoveAll(strings.TrimSuffix(p, ".kind") + ".d") // a big file's pieces
			os.Remove(strings.TrimSuffix(p, ".kind") + ".owner")
			os.Remove(p)
			os.WriteFile(strings.TrimSuffix(p, ".kind")+".gone", nil, 0600)
			n++
		}
		return nil
	})
	return n
}

func (h *Hub) pruneLoop() {
	for {
		time.Sleep(time.Hour)
		acct.mu.Lock()
		s := acct.d.Settings
		acct.mu.Unlock()
		if n := h.prune(s.PruneImages, s.PruneFiles); n > 0 {
			log.Printf("prune: removed %d old chat pictures and files", n)
		}
	}
}

// ---------------------------------------------------------------- update check

var upd struct {
	sync.Mutex
	at   time.Time // when GitHub was last asked
	repo string
	out  map[string]any
	ok   bool // it gave a whole answer
}

var githubAPI = "https://api.github.com" // the tests use their own

// update: the newest release on GitHub (if the admin set the project's repository). The apps compare it
// with their own version. The answer is kept for an hour; when someone presses "Check for updates"
// (?fresh=1), and after GitHub couldn't be reached, for a minute. GitHub allows 60 questions an hour.
func (h *Hub) update(w http.ResponseWriter, r *http.Request) {
	acct.mu.Lock()
	repo := acct.d.Settings.UpdateRepo
	acct.mu.Unlock()
	out := map[string]any{"current": appVersion, "repo": repo}
	if repo == "" || strings.Count(repo, "/") != 1 {
		jsonOut(w, 200, out)
		return
	}
	upd.Lock()
	defer upd.Unlock()
	keep := time.Hour
	if r.URL.Query().Get("fresh") != "" || !upd.ok {
		keep = time.Minute
	}
	if upd.repo == repo && time.Since(upd.at) < keep && upd.out != nil {
		jsonOut(w, 200, upd.out)
		return
	}
	// no answer: say so, and try again in a minute
	failed := func(why string) {
		out["error"] = why
		upd.at, upd.repo, upd.out, upd.ok = time.Now(), repo, out, false
		jsonOut(w, 200, out)
	}
	req, _ := http.NewRequest("GET", githubAPI+"/repos/"+repo+"/releases/latest", nil)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "sollight-server/"+appVersion)
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		failed("The server couldn't reach GitHub to check for updates. Try again in a few minutes.")
		return
	}
	defer resp.Body.Close()
	var rel struct {
		Tag    string `json:"tag_name"`
		Name   string `json:"name"`
		URL    string `json:"html_url"`
		Body   string `json:"body"`
		Assets []struct {
			Name string `json:"name"`
			URL  string `json:"browser_download_url"`
			Size int64  `json:"size"`
		} `json:"assets"`
	}
	if resp.StatusCode != 200 && resp.StatusCode != 404 { // 404: no release yet
		failed(fmt.Sprintf("GitHub didn't say what the newest version is (it answered %d). Try again later.", resp.StatusCode))
		return
	}
	if resp.StatusCode == 200 {
		if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&rel); err != nil {
			failed("GitHub's answer about the newest version couldn't be read. Try again in a few minutes.")
			return
		}
	}
	whole := true
	out["latest"] = strings.TrimPrefix(rel.Tag, "v")
	out["url"] = rel.URL
	out["notes"] = trunc(rel.Body, 3000)
	// one-click updates: the release's programs, and its signed list of them. The apps check the
	// signature themselves, so the server only passes these on.
	assets := map[string]map[string]any{}
	for _, a := range rel.Assets {
		if releaseURL(a.URL) {
			assets[a.Name] = map[string]any{"url": a.URL, "size": a.Size}
		}
	}
	out["assets"] = assets
	if m, ok := assets["SolLight-update.json"]; ok {
		if s, ok := assets["SolLight-update.json.sig"]; ok {
			man, e1 := fetchSmall(m["url"].(string))
			sig, e2 := fetchSmall(s["url"].(string))
			if e1 == nil && e2 == nil {
				out["manifest"], out["sig"] = string(man), strings.TrimSpace(string(sig))
			} else {
				whole = false // without them there's no Update now: ask again soon
			}
		}
	}
	out["newer"] = rel.Tag != "" && newerVersion(strings.TrimPrefix(rel.Tag, "v"), appVersion)
	upd.at, upd.repo, upd.out, upd.ok = time.Now(), repo, out, whole
	jsonOut(w, 200, out)
}

// releaseURL: a file attached to a GitHub release (the only place updates come from)
func releaseURL(u string) bool {
	return strings.HasPrefix(u, "https://github.com/") && strings.Contains(u, "/releases/download/")
}

func fetchSmall(u string) ([]byte, error) {
	req, _ := http.NewRequest("GET", u, nil)
	req.Header.Set("User-Agent", "sollight-server/"+appVersion)
	resp, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("GitHub answered %d", resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 64<<10))
}

// newerVersion: is a (like "1.2.0") newer than b?
func newerVersion(a, b string) bool {
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < 3; i++ {
		var x, y int
		if i < len(pa) {
			x = atoiSafe(pa[i])
		}
		if i < len(pb) {
			y = atoiSafe(pb[i])
		}
		if x != y {
			return x > y
		}
	}
	return false
}

func atoiSafe(s string) int {
	n := 0
	for _, c := range s {
		if c < '0' || c > '9' {
			break
		}
		n = n*10 + int(c-'0')
	}
	return n
}
