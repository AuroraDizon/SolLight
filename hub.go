package main

// The hub runs on the always-on server. It is a blind relay: every record and
// file it holds was encrypted on someone's device with a room key the hub never
// sees. It stores the newest version of each record, hands out changes, keeps
// short-lived "who's here" notes, and wakes waiting devices when something new
// arrives.

import (
	"bufio"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type hubRec struct {
	K string `json:"k"`
	S string `json:"s"`
	Q int64  `json:"q"`
}

type hubPres struct {
	S  string
	At time.Time
}

type hubSig struct {
	From string `json:"from"`
	S    string `json:"s"`
	at   time.Time
}

type hubRoom struct {
	sigs      map[string][]hubSig
	id        string
	tokenHash []byte
	seq       int64
	recs      map[string]*hubRec
	pres      map[string]hubPres
	logf      *os.File
	logLines  int
}

type Hub struct {
	mu    sync.Mutex
	dir   string
	rooms map[string]*hubRoom
	wake  chan struct{}
	presV int64
	maxMB int64
	turn  *Turn
	libs  []*mediaLib
}

var (
	reRoom  = regexp.MustCompile(`^[0-9a-f]{32}$`)
	reBlob  = regexp.MustCompile(`^[0-9a-f]{16}$`)
	rePiece = regexp.MustCompile(`^(0|[1-9][0-9]{0,5})$`)
	reKey   = regexp.MustCompile(`^[a-z]{1,8}(:[A-Za-z0-9 _.\-]{1,80}){0,3}$`)
)

func newHub(dir string, maxMB int64) *Hub {
	h := &Hub{dir: dir, rooms: map[string]*hubRoom{}, wake: make(chan struct{}), maxMB: maxMB}
	os.MkdirAll(filepath.Join(dir, "rooms"), 0700)
	ents, _ := os.ReadDir(filepath.Join(dir, "rooms"))
	for _, e := range ents {
		if e.IsDir() && reRoom.MatchString(e.Name()) {
			if r := h.loadRoom(e.Name()); r != nil {
				h.rooms[r.id] = r
			}
		}
	}
	log.Printf("hub: %d rooms loaded from %s", len(h.rooms), dir)
	return h
}

func (h *Hub) roomDir(id string) string { return filepath.Join(h.dir, "rooms", id) }

func (h *Hub) loadRoom(id string) *hubRoom {
	tok, err := os.ReadFile(filepath.Join(h.roomDir(id), "token"))
	if err != nil {
		return nil
	}
	th, _ := hex.DecodeString(strings.TrimSpace(string(tok)))
	r := &hubRoom{id: id, tokenHash: th, recs: map[string]*hubRec{}, pres: map[string]hubPres{}}
	if f, err := os.Open(filepath.Join(h.roomDir(id), "log.jsonl")); err == nil {
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 1<<20), 64<<20)
		for sc.Scan() {
			var rec hubRec
			if json.Unmarshal(sc.Bytes(), &rec) == nil && rec.K != "" {
				r.recs[rec.K] = &rec
				if rec.Q > r.seq {
					r.seq = rec.Q
				}
				r.logLines++
			}
		}
		f.Close()
	}
	h.compact(r)
	return r
}

// compact rewrites the log so it only holds the newest version of each record.
func (h *Hub) compact(r *hubRoom) {
	if r.logf != nil {
		r.logf.Close()
	}
	p := filepath.Join(h.roomDir(r.id), "log.jsonl")
	tmp := p + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err == nil {
		recs := make([]*hubRec, 0, len(r.recs))
		for _, x := range r.recs {
			recs = append(recs, x)
		}
		sort.Slice(recs, func(i, j int) bool { return recs[i].Q < recs[j].Q })
		w := bufio.NewWriter(f)
		for _, x := range recs {
			b, _ := json.Marshal(x)
			w.Write(append(b, '\n'))
		}
		w.Flush()
		f.Sync()
		f.Close()
		os.Rename(tmp, p)
	}
	r.logLines = len(r.recs)
	r.logf, _ = os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
}

func tokenHash(tok string) []byte { s := sha256.Sum256([]byte("hub:" + tok)); return s[:] }

// room returns the room if the token matches, creating it the first time it's used.
func (h *Hub) room(id, tok string) (*hubRoom, error) {
	if !reRoom.MatchString(id) || len(tok) < 32 {
		return nil, fmt.Errorf("bad room")
	}
	th := tokenHash(tok)
	if r := h.rooms[id]; r != nil {
		if subtle.ConstantTimeCompare(r.tokenHash, th) != 1 {
			return nil, fmt.Errorf("wrong key for this room")
		}
		return r, nil
	}
	os.MkdirAll(filepath.Join(h.roomDir(id), "blobs"), 0700)
	if err := os.WriteFile(filepath.Join(h.roomDir(id), "token"), []byte(hex.EncodeToString(th)), 0600); err != nil {
		return nil, err
	}
	r := &hubRoom{id: id, tokenHash: th, recs: map[string]*hubRec{}, pres: map[string]hubPres{}}
	h.compact(r)
	h.rooms[id] = r
	log.Printf("hub: new room %s…", id[:6])
	return r, nil
}

func (h *Hub) notify() {
	close(h.wake)
	h.wake = make(chan struct{})
}

func (h *Hub) cors(w http.ResponseWriter, r *http.Request) bool {
	o := r.Header.Get("Origin")
	w.Header().Add("Vary", "Origin") // a copy kept for a page without an Origin mustn't be reused for one with
	if o != "" && (strings.HasPrefix(o, "http://127.0.0.1:") || strings.HasPrefix(o, "http://localhost:") || o == "https://sollight.app") {
		w.Header().Set("Access-Control-Allow-Origin", o)
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-Room-Token, X-SL-Session, X-Blob-Kind")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
		w.Header().Set("Access-Control-Max-Age", "600")
		if r.Header.Get("Access-Control-Request-Private-Network") == "true" {
			w.Header().Set("Access-Control-Allow-Private-Network", "true")
		}
	}
	if r.Method == "OPTIONS" {
		w.WriteHeader(204)
		return true
	}
	return false
}

// homeOrTailnet allows this computer, the home network and Tailscale; nothing from the open internet.
func homeOrTailnet(remote string) bool {
	host, _, err := net.SplitHostPort(remote)
	if err != nil {
		host = remote
	}
	ip := net.ParseIP(host)
	if ip == nil {
		return false
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() {
		return true
	}
	_, cgnat, _ := net.ParseCIDR("100.64.0.0/10")
	_, ts6, _ := net.ParseCIDR("fd7a:115c:a1e0::/48")
	return cgnat.Contains(ip) || ts6.Contains(ip)
}

func (h *Hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if edition == "locked" && !homeOrTailnet(r.RemoteAddr) {
		http.Error(w, "Sol Light Locked only answers on the home network and Tailscale.", 403)
		return
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	p := r.URL.Path
	if !strings.HasPrefix(p, "/hub/") {
		serveStatic(w, r)
		return
	}
	if h.cors(w, r) {
		return
	}
	// open to anyone who can reach the server
	switch {
	case p == "/hub/ping":
		jsonOut(w, 200, map[string]any{"app": "sollight-server", "version": appVersion, "edition": edition, "relay": h.turn != nil, "media": len(h.libList()) > 0})
		return
	case p == "/hub/config":
		h.config(w, r)
		return
	case p == "/hub/auth/register" && r.Method == "POST":
		h.register(w, r)
		return
	case p == "/hub/auth/login" && r.Method == "POST":
		h.login(w, r)
		return
	case strings.HasPrefix(p, "/hub/fed/"):
		h.fed(w, r, strings.TrimPrefix(p, "/hub/fed/"))
		return
	case strings.HasPrefix(p, "/hub/hls/") && r.Method == "GET": // pieces of a video converted for the phone's player
		h.hlsFile(w, r, strings.TrimPrefix(p, "/hub/hls/"))
		return
	case strings.HasPrefix(p, "/hub/rhls/") && r.Method == "GET":
		h.remoteHLS(w, r, strings.TrimPrefix(p, "/hub/rhls/"))
		return
	case strings.HasPrefix(p, "/hub/media/") && r.Method == "GET": // signed in, or a friend's server with a share
		h.media(w, r, strings.TrimPrefix(p, "/hub/media/"))
		return
	}
	u := acct.userFor(r)
	if u == nil {
		fail(w, 401, "Sign in to this server first.")
		return
	}
	switch {
	case p == "/hub/auth/logout" && r.Method == "POST":
		h.logout(w, r)
	case p == "/hub/me":
		h.me(w, r, u)
	case p == "/hub/people":
		h.people(w, r, u)
	case p == "/hub/bugs" || strings.HasPrefix(p, "/hub/bugs/"):
		h.bugReports(w, r, u, strings.TrimPrefix(strings.TrimPrefix(p, "/hub/bugs"), "/"))
	case p == "/hub/feedback" && r.Method == "POST":
		h.feedback(w, r, u)
	case p == "/hub/update":
		h.update(w, r)
	case strings.HasPrefix(p, "/hub/admin/"):
		h.admin(w, r, u, strings.TrimPrefix(p, "/hub/admin/"))
	case p == "/hub/rooms" || strings.HasPrefix(p, "/hub/rooms/"):
		h.roomsAPI(w, r, u, strings.TrimPrefix(strings.TrimPrefix(p, "/hub/rooms"), "/"))
	case strings.HasPrefix(p, "/hub/term/"):
		h.terminal(w, r, u, strings.TrimPrefix(p, "/hub/term/"))
	case strings.HasPrefix(p, "/hub/files/"):
		h.files(w, r, u, strings.TrimPrefix(p, "/hub/files/"))
	case p == "/hub/history":
		h.history(w, r, u)
	case p == "/hub/watchlog":
		h.watchLog(w, r, u)
	case p == "/hub/friends" || strings.HasPrefix(p, "/hub/friends/"):
		h.friends(w, r, u, strings.TrimPrefix(strings.TrimPrefix(p, "/hub/friends"), "/"))
	case p == "/hub/shrink": // Server files › Make smaller… (admins)
		if !u.is("admin") {
			fail(w, 403, "Only the server's admins can do that.")
			return
		}
		hubShrink.serve(w, r, allFileRoots(), "server")
	case p == "/hub/gifs": // GIF search: the admin's key, for the app to ask GIPHY itself (their rules)
		acct.mu.Lock()
		k, rt := acct.d.Settings.GifKey, acct.d.Settings.GifRating
		acct.mu.Unlock()
		if k == "" {
			fail(w, 404, "GIF search isn't set up on this server.")
			return
		}
		if rt == "" {
			rt = "pg-13"
		}
		w.Header().Set("Cache-Control", "no-store")
		jsonOut(w, 200, map[string]string{"provider": "giphy", "key": k, "rating": rt})
	case p == "/hub/profile":
		h.profile(w, r, u)
	case p == "/hub/push" && r.Method == "POST":
		h.push(w, r, u)
	case p == "/hub/poll" && r.Method == "POST":
		h.poll(w, r, u)
	case p == "/hub/turn":
		out := map[string]any{"urls": []string{}}
		if h.turn != nil {
			un, pw := h.turn.Creds()
			out = map[string]any{"urls": h.turn.URLs(), "username": un, "credential": pw}
		}
		w.Header().Set("Cache-Control", "no-store")
		jsonOut(w, 200, out)
	case p == "/hub/signal" && r.Method == "POST":
		h.signal(w, r, u)
	case (p == "/hub/music/upload" || p == "/hub/media/upload") && r.Method == "POST":
		h.musicUpload(w, r)
	case p == "/hub/voices":
		h.voices(w, r, u)
	case p == "/hub/menus/hide" && r.Method == "POST":
		h.hideFolder(w, r, u)
	case p == "/hub/menus":
		h.menus(w, r, u)
	case p == "/hub/media/banner" && r.Method == "POST":
		h.media(w, r, "banner")
	case p == "/hub/media/setart" && r.Method == "POST":
		h.setArt(w, r, u)
	case (p == "/hub/music/mkdir" || p == "/hub/media/mkdir") && r.Method == "POST":
		h.musicMkdir(w, r)
	case strings.HasPrefix(p, "/hub/blob/"):
		h.blob(w, r, u)
	default:
		fail(w, 404, "Not found")
	}
}

type pushReq struct {
	Room  string `json:"room"`
	Token string `json:"token"`
	Recs  []struct {
		K    string `json:"k"`
		S    string `json:"s"`
		Base *int64 `json:"base"`
	} `json:"recs"`
}

func (h *Hub) push(w http.ResponseWriter, r *http.Request, u *User) {
	var req pushReq
	if err := json.NewDecoder(io.LimitReader(r.Body, 64<<20)).Decode(&req); err != nil {
		fail(w, 400, "Bad request")
		return
	}
	if !roomAllowed(u, req.Room) {
		fail(w, 403, "You aren't in this room.")
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	room, err := h.room(req.Room, req.Token)
	if err != nil {
		fail(w, 403, err.Error())
		return
	}
	type conflict struct {
		K   string  `json:"k"`
		Cur *hubRec `json:"cur"`
	}
	type storedRec struct {
		K string `json:"k"`
		Q int64  `json:"q"`
	}
	var conflicts []conflict
	stored := []storedRec{}
	for _, x := range req.Recs {
		if !reKey.MatchString(x.K) || len(x.S) > 48<<20 {
			continue
		}
		cur := room.recs[x.K]
		if x.Base != nil {
			curQ := int64(0)
			if cur != nil {
				curQ = cur.Q
			}
			if curQ != *x.Base {
				conflicts = append(conflicts, conflict{x.K, cur})
				continue
			}
		}
		room.seq++
		rec := &hubRec{K: x.K, S: x.S, Q: room.seq}
		room.recs[x.K] = rec
		if room.logf != nil {
			b, _ := json.Marshal(rec)
			room.logf.Write(append(b, '\n'))
			room.logLines++
		}
		stored = append(stored, storedRec{x.K, rec.Q})
	}
	if room.logf != nil {
		room.logf.Sync()
	}
	if room.logLines > 2*len(room.recs)+500 {
		h.compact(room)
	}
	if len(stored) > 0 {
		h.notify()
	}
	jsonOut(w, 200, map[string]any{"seq": room.seq, "stored": stored, "conflicts": conflicts})
}

type pollReq struct {
	Client string `json:"client"`
	Wait   int    `json:"wait"`
	PresV  int64  `json:"presV"`
	NoPres bool   `json:"noPres"` // the phone's notification listener: wake it for records only, not presence
	Rooms  []struct {
		ID    string `json:"id"`
		Token string `json:"token"`
		Since int64  `json:"since"`
		Pres  string `json:"pres"`
	} `json:"rooms"`
}

type pollRoomOut struct {
	Sig   []hubSig          `json:"sig,omitempty"`
	Seq   int64             `json:"seq"`
	Recs  []*hubRec         `json:"recs"`
	More  bool              `json:"more"`
	Pres  map[string]string `json:"pres"`
	Error string            `json:"error,omitempty"`
}

func (h *Hub) poll(w http.ResponseWriter, r *http.Request, u *User) {
	var req pollReq
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil || len(req.Client) < 8 || len(req.Client) > 64 {
		fail(w, 400, "Bad request")
		return
	}
	if max := map[bool]int{false: 25, true: 55}[req.NoPres]; req.Wait > max {
		req.Wait = max
	}
	deadline := time.Now().Add(time.Duration(req.Wait) * time.Second)
	denied := map[string]bool{}
	for _, x := range req.Rooms {
		if !roomAllowed(u, x.ID) {
			denied[x.ID] = true
		}
	}
	h.mu.Lock()
	// record this device's presence notes first
	changedPres := false
	for _, x := range req.Rooms {
		if x.Pres == "" || len(x.Pres) > 8192 || denied[x.ID] {
			continue
		}
		if room, err := h.room(x.ID, x.Token); err == nil {
			old, had := room.pres[req.Client]
			room.pres[req.Client] = hubPres{S: x.Pres, At: time.Now()}
			if !had || old.S != x.Pres {
				changedPres = true
			}
		}
	}
	if changedPres {
		h.presV++
		h.notify()
	}
	for {
		out := map[string]*pollRoomOut{}
		got := false
		for _, x := range req.Rooms {
			ro := &pollRoomOut{Recs: []*hubRec{}, Pres: map[string]string{}}
			out[x.ID] = ro
			if denied[x.ID] {
				ro.Error = "not a member"
				continue
			}
			room, err := h.room(x.ID, x.Token)
			if err != nil {
				ro.Error = err.Error()
				continue
			}
			ro.Seq = room.seq
			for _, rec := range room.recs {
				if rec.Q > x.Since {
					ro.Recs = append(ro.Recs, rec)
				}
			}
			sort.Slice(ro.Recs, func(i, j int) bool { return ro.Recs[i].Q < ro.Recs[j].Q })
			if len(ro.Recs) > 300 {
				ro.Recs = ro.Recs[:300]
				ro.More = true
				ro.Seq = ro.Recs[len(ro.Recs)-1].Q
			}
			if len(ro.Recs) > 0 {
				got = true
			}
			if q := room.sigs[req.Client]; len(q) > 0 {
				for _, s := range q {
					if time.Since(s.at) < time.Minute {
						ro.Sig = append(ro.Sig, s)
					}
				}
				delete(room.sigs, req.Client)
				if len(ro.Sig) > 0 {
					got = true
				}
			}
			for c, pr := range room.pres {
				age := time.Since(pr.At)
				if age > 2*time.Minute {
					delete(room.pres, c)
					continue
				}
				if c != req.Client && age < 75*time.Second {
					ro.Pres[c] = pr.S
				}
			}
		}
		if got || (!req.NoPres && h.presV != req.PresV) || !time.Now().Before(deadline) {
			resp := map[string]any{"rooms": out, "presV": h.presV}
			h.mu.Unlock()
			jsonOut(w, 200, resp)
			return
		}
		wake := h.wake
		h.mu.Unlock()
		select {
		case <-wake:
		case <-time.After(time.Until(deadline)):
		case <-r.Context().Done():
			return
		}
		h.mu.Lock()
	}
}

// signal passes a sealed call-setup note to one device; it's kept for a minute at most.
func (h *Hub) signal(w http.ResponseWriter, r *http.Request, u *User) {
	var req struct {
		Room  string `json:"room"`
		Token string `json:"token"`
		From  string `json:"from"`
		To    string `json:"to"`
		S     string `json:"s"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 256<<10)).Decode(&req); err != nil || len(req.To) < 8 || len(req.To) > 64 || len(req.S) > 200<<10 {
		fail(w, 400, "Bad request")
		return
	}
	if !roomAllowed(u, req.Room) {
		fail(w, 403, "You aren't in this room.")
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	room, err := h.room(req.Room, req.Token)
	if err != nil {
		fail(w, 403, err.Error())
		return
	}
	if room.sigs == nil {
		room.sigs = map[string][]hubSig{}
	}
	q := room.sigs[req.To]
	if len(q) > 300 {
		q = q[len(q)-300:]
	}
	room.sigs[req.To] = append(q, hubSig{From: req.From, S: req.S, at: time.Now()})
	h.notify()
	jsonOut(w, 200, map[string]bool{"ok": true})
}

// Files sent in rooms. Small ones (and everything from apps before 1.0.2) are one sealed file,
// blobs/<id>. Bigger ones come in sealed pieces, blobs/<id>.d/<n>, each locked on the sender's
// device on its own, so no file is ever held whole in memory here or on the devices. Pieces can be
// sent again after a dropped connection; GET /hub/blob/<room>/<id>?pieces lists the ones that arrived.
const blobPieceMax = 9 << 20 // a sealed piece: 8 MiB of the file plus a little

// blobLimit: the admin's "largest file" in bytes, 0 for no limit
func (h *Hub) blobLimit() int64 {
	if h.maxMB < 0 {
		return 0
	}
	return h.maxMB << 20
}

// diskOK: keep a margin free so the server's disk never fills up completely
func diskOK(dir string, adding int64) bool {
	free := diskFree(dir)
	return free == 0 || int64(free)-adding > 2<<30 // 0: unknown, let it through
}

// saveStream copies the request body into path through a temporary file, up to max bytes
func saveStream(path string, body io.Reader, max int64) (int64, error) {
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err != nil {
		return 0, err
	}
	n, err := io.Copy(f, io.LimitReader(body, max+1))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil && n > max {
		err = errTooBig
	}
	if err != nil {
		os.Remove(tmp)
		return n, err
	}
	return n, os.Rename(tmp, path)
}

var errTooBig = errors.New("too big")

func dirSize(dir string) int64 {
	var n int64
	ents, _ := os.ReadDir(dir)
	for _, e := range ents {
		if i, err := e.Info(); err == nil && !e.IsDir() {
			n += i.Size()
		}
	}
	return n
}

func (h *Hub) blob(w http.ResponseWriter, r *http.Request, u *User) {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/hub/blob/"), "/")
	if len(parts) < 2 || len(parts) > 3 || !reRoom.MatchString(parts[0]) || !reBlob.MatchString(parts[1]) || (len(parts) == 3 && !rePiece.MatchString(parts[2])) {
		fail(w, 404, "Not found")
		return
	}
	if !roomAllowed(u, parts[0]) {
		fail(w, 403, "You aren't in this room.")
		return
	}
	h.mu.Lock()
	_, err := h.room(parts[0], r.Header.Get("X-Room-Token"))
	h.mu.Unlock()
	if err != nil {
		fail(w, 403, err.Error())
		return
	}
	blobs := filepath.Join(h.roomDir(parts[0]), "blobs")
	path := filepath.Join(blobs, parts[1])
	// Files never change once stored. Whoever starts sending a file owns it (<id>.owner): only
	// they add its pieces, and only they or a moderator may remove a stopped one. Files sent
	// before 1.0.2 have no owner file: they can still be read, and only moderators remove them.
	ownerOf := func() string { b, _ := os.ReadFile(path + ".owner"); return strings.TrimSpace(string(b)) }
	claim := func() bool { // true if this person may add to this file
		if _, err := os.Stat(path + ".owner"); err != nil {
			if _, err := os.Stat(path + ".d"); err == nil {
				return false // pieces from before owners were kept: nobody adds to them
			}
		}
		if f, err := os.OpenFile(path+".owner", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600); err == nil {
			f.WriteString(u.ID)
			f.Close()
			return true
		}
		return ownerOf() == u.ID
	}
	limit := h.blobLimit()
	tooBig := func() { fail(w, 413, fmt.Sprintf("Files are limited to %d MB on this server.", h.maxMB)) }
	if len(parts) == 3 { // one piece of a big file
		pdir := path + ".d"
		pp := filepath.Join(pdir, parts[2])
		switch r.Method {
		case "PUT":
			if _, err := os.Stat(path); err == nil || !claim() {
				fail(w, 403, "That file belongs to someone else.")
				return
			}
			if _, err := os.Stat(pp); err == nil { // already here (sent again after a lost answer): keep the first
				jsonOut(w, 200, map[string]bool{"ok": true})
				return
			}
			if r.ContentLength > blobPieceMax {
				fail(w, 413, "That piece is too big.")
				return
			}
			if limit > 0 && dirSize(pdir)+r.ContentLength > limit+limit/50+(1<<20) {
				tooBig()
				return
			}
			if !diskOK(blobs, blobPieceMax) {
				fail(w, 507, "The server's disk is nearly full, so it can't take this file. Ask the admin to make some room.")
				return
			}
			os.MkdirAll(pdir, 0700)
			if _, err := saveStream(pp, r.Body, blobPieceMax); err != nil {
				if err == errTooBig {
					fail(w, 413, "That piece is too big.")
				} else {
					fail(w, 500, "Couldn't store it")
				}
				return
			}
			if k := blobKind(r); k != "" {
				os.WriteFile(path+".kind", []byte(k), 0600)
			}
			jsonOut(w, 200, map[string]bool{"ok": true})
		case "GET":
			f, err := os.Open(pp)
			if err != nil {
				if _, e := os.Stat(path + ".gone"); e == nil {
					fail(w, 410, "This was cleared off the server.")
					return
				}
				fail(w, 404, "Not here yet")
				return
			}
			defer f.Close()
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("Cache-Control", "no-store")
			io.Copy(w, f)
		default:
			fail(w, 405, "No")
		}
		return
	}
	switch r.Method {
	case "PUT":
		if _, err := os.Stat(path); err == nil {
			if ownerOf() == u.ID { // sent again after a lost answer: the first copy stays, and that's fine
				jsonOut(w, 200, map[string]bool{"ok": true})
				return
			}
			fail(w, 409, "A file with that name is already here.")
			return
		}
		if _, err := os.Stat(path + ".d"); err == nil || !claim() {
			fail(w, 403, "That file belongs to someone else.")
			return
		}
		max := limit
		if max == 0 {
			max = 1 << 40
		}
		if r.ContentLength > max+1024 {
			tooBig()
			return
		}
		if !diskOK(blobs, r.ContentLength) {
			fail(w, 507, "The server's disk is nearly full, so it can't take this file. Ask the admin to make some room.")
			return
		}
		if _, err := saveStream(path, r.Body, max+1024); err != nil {
			if err == errTooBig {
				tooBig()
			} else {
				fail(w, 500, "Couldn't store it")
			}
			return
		}
		if k := blobKind(r); k != "" {
			os.WriteFile(path+".kind", []byte(k), 0600)
		}
		jsonOut(w, 200, map[string]bool{"ok": true})
	case "GET":
		if _, ok := r.URL.Query()["pieces"]; ok { // which pieces of a big file have arrived
			have := []int{}
			ents, _ := os.ReadDir(path + ".d")
			for _, e := range ents {
				if n, err := strconv.Atoi(e.Name()); err == nil && rePiece.MatchString(e.Name()) {
					have = append(have, n)
				}
			}
			jsonOut(w, 200, map[string]any{"have": have})
			return
		}
		f, err := os.Open(path)
		if err != nil {
			if _, e := os.Stat(path + ".gone"); e == nil {
				fail(w, 410, "This was cleared off the server.")
				return
			}
			fail(w, 404, "Not here yet")
			return
		}
		defer f.Close()
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Cache-Control", "no-store")
		if st, err := f.Stat(); err == nil {
			w.Header().Set("Content-Length", strconv.FormatInt(st.Size(), 10))
		}
		io.Copy(w, f)
	case "DELETE": // a big file whose sending was stopped: its pieces go
		if ownerOf() != u.ID && !u.is("moderator") {
			fail(w, 403, "Only the person who sent it, or a moderator, can remove it.")
			return
		}
		if _, err := os.Stat(path + ".d"); err == nil {
			os.RemoveAll(path + ".d")
			os.Remove(path + ".kind")
			os.Remove(path + ".owner")
		}
		jsonOut(w, 200, map[string]bool{"ok": true})
	default:
		fail(w, 405, "No")
	}
}

func runHub(addr, dir string, maxMB int64, turnPort int, libs []*mediaLib, domain string) {
	acct = openAccounts(dir)
	acct.mu.Lock()
	if len(acct.d.Users) == 0 {
		setupCode = newSetupCode()
		os.WriteFile(filepath.Join(dir, "setup-code.txt"), []byte(setupCode+"\n"), 0o600)
		log.Printf("setup: no accounts yet. The first account becomes the admin. %s it needs the setup code %s (also in %s)", map[bool]string{true: "From any other computer", false: "From outside this computer and its home network"}[edition == "locked"], setupCode, filepath.Join(dir, "setup-code.txt"))
	}
	acct.mu.Unlock()
	setupFileRoots(dir, nil)
	hubTrash.file = filepath.Join(dir, "trash.json")
	go hubTrash.loop()
	terms.dir = dir
	bugs.dir = filepath.Join(dir, "bugs")
	serverDomain = domain
	if acct.d.Settings.MaxMB != 0 {
		maxMB = acct.d.Settings.MaxMB
	}
	h := newHub(dir, maxMB)
	go h.pruneLoop()
	flagLib = libs
	acct.mu.Lock()
	h.rebuildLibs()
	acct.mu.Unlock()
	for _, l := range h.libList() {
		log.Printf("hub: sharing %s %q from %s", l.Kind, l.Name, l.root)
	}
	if p, ok := tool("ffmpeg"); ok && haveTool("ffprobe") {
		log.Printf("video: using %s for videos that need converting", p)
	} else if runtime.GOOS == "windows" {
		log.Printf("video: ffmpeg.exe and ffprobe.exe not found. MKV files and videos with Dolby or DTS sound won't play until you put them next to SolLightServer.exe (see the server guide)")
	} else {
		log.Printf("video: ffmpeg not found. MKV files and videos with Dolby or DTS sound won't play until it's installed: sudo apt install ffmpeg")
	}
	if turnPort > 0 {
		h.turn = newTurn(turnPort)
		h.turn.Run()
	}
	log.Printf("Sol Light server %s (%s edition): listening on %s", appVersion, editionName(), addr)
	if _, port, err := net.SplitHostPort(addr); err == nil {
		log.Printf("On this computer, open http://localhost:%s (in the Sol Light app or a browser). Data is kept in %s", port, dir)
		if strings.HasPrefix(addr, "127.0.0.1:") || strings.HasPrefix(addr, "localhost:") {
			log.Printf("Only this computer can reach it. Start it with --listen 0.0.0.0:%s to let the home network in.", port)
		}
	}
	if domain != "" {
		// also answer on the plain address (this computer only, unless --listen says otherwise),
		// so the server's own PC can always reach it
		go func() {
			srv := &http.Server{Addr: addr, Handler: h, ReadHeaderTimeout: 15 * time.Second}
			if err := srv.ListenAndServe(); err != nil {
				log.Printf("also on %s: %v", addr, err)
			}
		}()
		serveTLS(h, domain, dir)
		return
	}
	srv := &http.Server{Addr: addr, Handler: h, ReadHeaderTimeout: 15 * time.Second}
	if err := srv.ListenAndServe(); err != nil {
		log.Fatal(err)
	}
}
