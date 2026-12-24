package main

/* What each person has been watching, listening to and reading, for their friends to see on their
   profile (unless they switch that off: Settings › Your account). Only titles are kept, never where
   the files are, and only the last 20 of each kind. One small file per account in <data>/history. */

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type historyItem struct {
	Kind   string `json:"kind"` // watch | music | read
	Title  string `json:"title"`
	Detail string `json:"detail,omitempty"`
	URL    string `json:"url,omitempty"` // a video played from a link
	At     int64  `json:"at"`
}

// A video played from a link (Watch › Play from a link) is saved by its own title, not its web
// address. Only the video sites' own title services are asked (YouTube, Vimeo, Dailymotion);
// nothing else is fetched by the server.
var linkTitles = struct {
	sync.Mutex
	m map[string]linkSeen
}{m: map[string]linkSeen{}}

type linkSeen struct {
	title, site string
	at          time.Time
}

var oembedAt = map[string]string{
	"youtube":     "https://www.youtube.com/oembed?format=json&url=",
	"vimeo":       "https://vimeo.com/api/oembed.json?url=",
	"dailymotion": "https://www.dailymotion.com/services/oembed?format=json&url=",
}

var oembedClient = &http.Client{Timeout: 6 * time.Second}

// linkTitle: the video's title and the site's name ("" title when it can't be found)
// net: false answers from what's already known, without asking anyone
func linkTitle(raw string, net bool) (string, string) {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return "", ""
	}
	linkTitles.Lock()
	if v, ok := linkTitles.m[raw]; ok && (v.title != "" || !net || time.Since(v.at) < time.Hour) {
		linkTitles.Unlock() // a site that didn't answer is asked again an hour later
		return v.title, v.site
	}
	linkTitles.Unlock()
	host := strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
	host = strings.TrimPrefix(strings.TrimPrefix(host, "m."), "music.")
	site, api := host, ""
	switch {
	case host == "youtube.com" || host == "youtu.be":
		site, api = "YouTube", oembedAt["youtube"]
	case host == "vimeo.com" || host == "player.vimeo.com":
		site, api = "Vimeo", oembedAt["vimeo"]
	case host == "dailymotion.com" || host == "dai.ly":
		site, api = "Dailymotion", oembedAt["dailymotion"]
	case host == "twitch.tv":
		site = "Twitch"
	}
	title := ""
	if !net {
		return "", site
	}
	if api != "" {
		if resp, err := oembedClient.Get(api + url.QueryEscape(raw)); err == nil {
			var j struct {
				Title  string `json:"title"`
				Author string `json:"author_name"`
			}
			if resp.StatusCode == 200 && json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(&j) == nil {
				title = strings.TrimSpace(j.Title)
				if j.Author != "" && title != "" {
					site += " · " + trunc(strings.TrimSpace(j.Author), 60)
				}
			}
			resp.Body.Close()
		}
	} else if site == "Twitch" {
		if p := strings.Trim(u.Path, "/"); p != "" && !strings.Contains(p, "/") {
			title = p + " on Twitch"
		} else if strings.HasPrefix(p, "videos/") {
			title = "A Twitch video"
		}
	} else if b := path.Base(u.Path); b != "" && b != "/" && b != "." { // a video file: its name
		if n, err := url.PathUnescape(b); err == nil {
			title = strings.TrimSuffix(n, path.Ext(n))
		}
	}
	title = trunc(title, 120)
	linkTitles.Lock()
	if len(linkTitles.m) > 2000 {
		linkTitles.m = map[string]linkSeen{}
	}
	linkTitles.m[raw] = linkSeen{title, site, time.Now()}
	linkTitles.Unlock()
	return title, site
}

func isLink(s string) bool {
	return strings.HasPrefix(s, "https://") || strings.HasPrefix(s, "http://")
}

// linkItem: a link entry with its title (also mends entries saved before titles were looked up)
func linkItem(x historyItem, net bool) historyItem {
	if x.Kind != "watch" {
		return x
	}
	if isLink(x.Detail) {
		x.URL = x.Detail
	} else if !(x.URL != "" && x.Detail == "") { // a link whose title wasn't found yet is tried again
		return x
	}
	t, site := linkTitle(x.URL, net)
	if t != "" {
		x.Title, x.Detail = t, site
		if site == "Twitch" {
			x.Detail = ""
		}
	} else {
		x.Title, x.Detail = firstOf(site, x.Title), ""
	}
	return x
}

// mendLinks: old link entries get their titles, once (the file is saved again)
func (h *Hub) mendLinks(id string) {
	list := h.historyOf(id)
	changed := false
	for i, x := range list {
		if y := linkItem(x, true); y != x {
			list[i], changed = y, true
		}
	}
	if !changed {
		return
	}
	historyMu.Lock()
	defer historyMu.Unlock()
	data, _ := json.Marshal(list)
	writeAtomic(h.historyFile(id), data)
}

var historyMu sync.Mutex

func (h *Hub) historyFile(id string) string { return filepath.Join(h.dir, "history", id+".json") }

func (h *Hub) historyOf(id string) []historyItem {
	historyMu.Lock()
	defer historyMu.Unlock()
	out := []historyItem{}
	if b, err := os.ReadFile(h.historyFile(id)); err == nil {
		json.Unmarshal(b, &out)
	}
	return out
}

// POST /hub/history {kind, title, detail}: something was just started. GET: your own. DELETE: clear it.
func (h *Hub) history(w http.ResponseWriter, r *http.Request, u *User) {
	switch r.Method {
	case "GET":
		jsonOut(w, 200, map[string]any{"history": h.historyOf(u.ID)})
		return
	case "DELETE":
		historyMu.Lock()
		os.Remove(h.historyFile(u.ID))
		historyMu.Unlock()
		jsonOut(w, 200, map[string]bool{"ok": true})
		return
	}
	var b historyItem
	if readJSON(r, 4096, &b) != nil || strings.TrimSpace(b.Title) == "" {
		fail(w, 400, "Bad request")
		return
	}
	switch b.Kind {
	case "watch", "music", "read":
	default:
		fail(w, 400, "Bad kind")
		return
	}
	b.Title, b.Detail, b.At = trunc(strings.TrimSpace(b.Title), 120), strings.TrimSpace(b.Detail), time.Now().Unix()
	if len(b.Detail) > 400 {
		b.Detail = ""
	}
	b.URL = ""
	b = linkItem(b, true)
	b.Detail = trunc(b.Detail, 120)
	list := h.historyOf(u.ID)
	historyMu.Lock()
	defer historyMu.Unlock()
	// the same thing again moves to the top instead of appearing twice
	keep := []historyItem{b}
	count := map[string]int{b.Kind: 1}
	for _, x := range list {
		if x.Kind == b.Kind && x.Title == b.Title && x.Detail == b.Detail && x.URL == b.URL {
			continue
		}
		if count[x.Kind] < 20 {
			count[x.Kind]++
			keep = append(keep, x)
		}
	}
	data, _ := json.Marshal(keep)
	os.MkdirAll(filepath.Dir(h.historyFile(u.ID)), 0o700)
	if err := writeAtomic(h.historyFile(u.ID), data); err != nil {
		fail(w, 500, "Couldn't save that.")
		return
	}
	jsonOut(w, 200, map[string]bool{"ok": true})
}
