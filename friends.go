package main

/* Friends, profiles and shared libraries.

   Everyone has a friend code (like "K7QM-2XPA"). A friend on the same server is added by the
   code alone; a friend on another server by "CODE@https://their.server". The two servers then
   talk to each other directly (the /hub/fed/ addresses), using a secret the two friends' servers
   agree on when the request is made, so nobody else can pretend to be either of them.

   Shared libraries: someone can share their server's Watch, Read or Music libraries with a
   friend. The friend's own server fetches the library from the sharing server on the friend's
   behalf, so the friend's app only ever talks to its own server. */

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

var fedClient = &http.Client{Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func normServer(s string) string {
	s = strings.TrimRight(strings.TrimSpace(s), "/")
	if s == "" {
		return ""
	}
	if !strings.HasPrefix(s, "http://") && !strings.HasPrefix(s, "https://") {
		s = "https://" + s
	}
	u, err := url.Parse(s)
	if err != nil || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host
}

// isHere: does this server address mean this server?
func isHere(server string, r *http.Request) bool {
	if server == "" {
		return true
	}
	me := normServer(publicURL(r))
	return server == me || (r != nil && normServer("http://"+r.Host) == server) || (r != nil && normServer("https://"+r.Host) == server)
}

func fedPost(server, path string, body any, out any) error {
	b, _ := json.Marshal(body)
	resp, err := fedClient.Post(server+"/hub/fed/"+path, "application/json", bytes.NewReader(b))
	if err != nil {
		return fmt.Errorf("couldn't reach %s", server)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		var e struct{ Error string }
		json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&e)
		if e.Error == "" {
			e.Error = resp.Status
		}
		return fmt.Errorf("%s said: %s", server, e.Error)
	}
	if out != nil {
		return json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(out)
	}
	return nil
}

func (u *User) friend(code, server string) *Friend {
	for _, f := range u.Friends {
		if f.Code == code && f.Server == server {
			return f
		}
	}
	return nil
}

func (u *User) dropFriend(code, server string) {
	out := u.Friends[:0]
	for _, f := range u.Friends {
		if !(f.Code == code && f.Server == server) {
			out = append(out, f)
		}
	}
	u.Friends = out
	sh := u.Shared[:0]
	for _, s := range u.Shared {
		if !(s.FromCode == code && s.FromServer == server) {
			sh = append(sh, s)
		}
	}
	u.Shared = sh
}

func parseAddress(a string) (code, server string) {
	a = strings.TrimSpace(a)
	if c, s, ok := strings.Cut(a, "@"); ok {
		return normCode(c), normServer(s)
	}
	return normCode(a), ""
}

// friends: GET the list; POST add / answer / remove / share
func (h *Hub) friends(w http.ResponseWriter, r *http.Request, u *User, what string) {
	acct.mu.Lock()
	on := acct.feature("friends")
	acct.mu.Unlock()
	if !on {
		fail(w, 403, "Friends are switched off on this server.")
		return
	}
	var b struct {
		Address, Code, Server string
		Accept                bool
		Libs                  []string
	}
	if r.Method == "POST" {
		if readJSON(r, 64<<10, &b) != nil {
			fail(w, 400, "Bad request")
			return
		}
	}
	if b.Code != "" {
		b.Code = normCode(b.Code)
		b.Server = normServer(b.Server)
		if isHere(b.Server, r) {
			b.Server = ""
		}
	}
	me := normServer(publicURL(r))
	switch what {
	case "":
		acct.mu.Lock()
		type fOut struct {
			*Friend
			Display string   `json:"display"`
			Avatar  string   `json:"avatar,omitempty"`
			About   string   `json:"about,omitempty"`
			Libs    []string `json:"sharedLibs,omitempty"` // libraries I share with them
		}
		list := []fOut{}
		for _, f := range u.Friends {
			o := fOut{Friend: &Friend{Code: f.Code, Server: f.Server, Name: f.Name, State: f.State, Since: f.Since}, Display: f.Name}
			if f.Server == "" {
				if x := acct.byCode(f.Code); x != nil {
					o.Display, o.Avatar, o.About = x.Display, x.Avatar, x.About
				}
			}
			for _, s := range acct.d.Shares {
				if s.Owner == u.ID && s.FriendCode == f.Code && s.FriendServer == f.Server {
					o.Libs = s.Libs
				}
			}
			list = append(list, o)
		}
		shared := u.Shared
		acct.mu.Unlock()
		jsonOut(w, 200, map[string]any{"code": u.Code, "address": u.Code + "@" + me, "privateAddress": addressIsPrivate(me), "friends": list, "shared": shared})
		return
	case "add":
		code, server := parseAddress(b.Address)
		if len(code) != 9 {
			fail(w, 400, "Friend codes look like K7QM-2XPA, or K7QM-2XPA@https://their.server for someone on another server.")
			return
		}
		if isHere(server, r) {
			server = ""
		}
		secret := randHex(24)
		if server == "" {
			acct.mu.Lock()
			x := acct.byCode(code)
			if x == nil || x.ID == u.ID {
				acct.mu.Unlock()
				fail(w, 404, "Nobody on this server has that friend code.")
				return
			}
			if f := u.friend(code, ""); f != nil {
				acct.mu.Unlock()
				fail(w, 409, "You've already added them.")
				return
			}
			// they'd already asked you: that makes you friends
			if f := x.friend(u.Code, ""); f != nil && f.State == "outgoing" {
				f.State = "friends"
				u.Friends = append(u.Friends, &Friend{Code: code, Name: x.Display, State: "friends", Secret: f.Secret, Since: time.Now().Unix()})
			} else {
				u.Friends = append(u.Friends, &Friend{Code: code, Name: x.Display, State: "outgoing", Secret: secret, Since: time.Now().Unix()})
				x.Friends = append(x.Friends, &Friend{Code: u.Code, Name: u.Display, State: "incoming", Secret: secret, Since: time.Now().Unix()})
			}
			acct.dirty = true
			acct.mu.Unlock()
		} else {
			acct.mu.Lock()
			name := u.Display
			from := u.Code
			acct.mu.Unlock()
			var out struct{ Name string }
			if err := fedPost(server, "friend", map[string]string{"to": code, "from": from, "fromServer": me, "fromName": name, "secret": secret}, &out); err != nil {
				fail(w, 502, err.Error())
				return
			}
			acct.mu.Lock()
			if u.friend(code, server) == nil {
				u.Friends = append(u.Friends, &Friend{Code: code, Server: server, Name: out.Name, State: "outgoing", Secret: secret, Since: time.Now().Unix()})
			}
			acct.dirty = true
			acct.mu.Unlock()
		}
	case "answer", "remove":
		acct.mu.Lock()
		f := u.friend(b.Code, b.Server)
		if f == nil {
			acct.mu.Unlock()
			fail(w, 404, "That person isn't on your list.")
			return
		}
		accept := what == "answer" && b.Accept && f.State == "incoming"
		secret := f.Secret
		if accept {
			f.State = "friends"
			f.Since = time.Now().Unix()
		} else {
			u.dropFriend(b.Code, b.Server)
			h.revokeSharesLocked(u.ID, b.Code, b.Server)
		}
		if b.Server == "" {
			if x := acct.byCode(b.Code); x != nil {
				if xf := x.friend(u.Code, ""); xf != nil {
					if accept {
						xf.State = "friends"
						xf.Since = f.Since
					} else {
						x.dropFriend(u.Code, "")
						h.revokeSharesLocked(x.ID, u.Code, "")
					}
				}
			}
		}
		acct.dirty = true
		from := u.Code
		acct.mu.Unlock()
		if b.Server != "" {
			path := "remove"
			if accept {
				path = "answer"
			}
			go fedPost(b.Server, path, map[string]any{"to": b.Code, "from": from, "fromServer": me, "secret": secret, "accept": true}, nil)
		}
	case "share":
		acct.mu.Lock()
		if !acct.feature("librarySharing") {
			acct.mu.Unlock()
			fail(w, 403, "Library sharing is switched off on this server.")
			return
		}
		if !u.is("admin") && !acct.d.Settings.MembersShare {
			acct.mu.Unlock()
			fail(w, 403, "On this server only admins can share libraries.")
			return
		}
		f := u.friend(b.Code, b.Server)
		if f == nil || f.State != "friends" {
			acct.mu.Unlock()
			fail(w, 404, "You can only share with friends.")
			return
		}
		libs := []string{}
		for _, id := range b.Libs {
			if l := h.lib(id); l != nil {
				libs = append(libs, l.ID)
			}
		}
		var sh *OutShare
		for _, s := range acct.d.Shares {
			if s.Owner == u.ID && s.FriendCode == b.Code && s.FriendServer == b.Server {
				sh = s
			}
		}
		token := randHex(24)
		if sh == nil {
			sh = &OutShare{ID: randHex(6), Owner: u.ID, FriendCode: b.Code, FriendServer: b.Server, Made: time.Now().Unix()}
			acct.d.Shares = append(acct.d.Shares, sh)
		}
		sh.TokenHash = sha(token)
		sh.Libs = libs
		if len(libs) == 0 {
			h.revokeSharesLocked(u.ID, b.Code, b.Server)
		}
		rs := RemoteShare{ID: sh.ID, FromCode: u.Code, FromName: u.Display, Token: token, Libs: libs}
		secret := f.Secret
		if b.Server == "" {
			if x := acct.byCode(b.Code); x != nil {
				x.setShared(rs)
			}
		}
		acct.dirty = true
		acct.saveLocked()
		acct.mu.Unlock()
		if b.Server != "" {
			rs.FromServer = me
			if err := fedPost(b.Server, "share", map[string]any{"to": b.Code, "from": rs.FromCode, "fromServer": me, "secret": secret, "share": rs}, nil); err != nil {
				fail(w, 502, err.Error())
				return
			}
		}
	default:
		fail(w, 404, "Not found")
		return
	}
	jsonOut(w, 200, map[string]bool{"ok": true})
}

func (u *User) setShared(rs RemoteShare) {
	out := u.Shared[:0]
	for _, s := range u.Shared {
		if !(s.FromCode == rs.FromCode && s.FromServer == rs.FromServer) {
			out = append(out, s)
		}
	}
	if len(rs.Libs) > 0 {
		out = append(out, rs)
	}
	u.Shared = out
}

func (h *Hub) revokeSharesLocked(owner, code, server string) {
	out := acct.d.Shares[:0]
	for _, s := range acct.d.Shares {
		if !(s.Owner == owner && s.FriendCode == code && s.FriendServer == server) {
			out = append(out, s)
		}
	}
	acct.d.Shares = out
	if server == "" {
		if o := acct.byID(owner); o != nil {
			if x := acct.byCode(code); x != nil {
				x.setShared(RemoteShare{FromCode: o.Code})
			}
		}
	}
}

// profile: a friend's name, picture and about text
func (h *Hub) profile(w http.ResponseWriter, r *http.Request, u *User) {
	q := r.URL.Query()
	code, server := normCode(q.Get("code")), normServer(q.Get("server"))
	if isHere(server, r) {
		server = ""
	}
	card := q.Get("card") == "1"
	acct.mu.Lock()
	if server == "" {
		x := acct.byCode(code)
		if id := q.Get("id"); id != "" {
			x = acct.byID(id)
		}
		if x == nil || x.Disabled {
			acct.mu.Unlock()
			fail(w, 404, "Nobody here has that code.")
			return
		}
		// everyone signed in to this server sees the profile. What they've been watching, listening to
		// and reading: only their friends, or everyone here if they chose that
		f := x.friend(u.Code, "")
		out := h.profileOut(x, card, x.ID == u.ID || x.HistoryAll || f != nil && f.State == "friends")
		acct.mu.Unlock()
		jsonOut(w, 200, out)
		return
	}
	f := u.friend(code, server)
	if f == nil || f.State != "friends" {
		acct.mu.Unlock()
		fail(w, 404, "They aren't on your friends list.")
		return
	}
	secret, from := f.Secret, u.Code
	acct.mu.Unlock()
	var out map[string]any
	if err := fedPost(server, "profile", map[string]string{"to": code, "from": from, "fromServer": normServer(publicURL(r)), "secret": secret}, &out); err != nil {
		fail(w, 502, err.Error())
		return
	}
	jsonOut(w, 200, out)
}

// ---------------------------------------------------------------- server to server

func (h *Hub) fed(w http.ResponseWriter, r *http.Request, what string) {
	var b struct {
		To, From, FromServer, FromName, Secret string
		Accept                                 bool
		Share                                  RemoteShare
	}
	if r.Method != "POST" || readJSON(r, 64<<10, &b) != nil {
		fail(w, 400, "Bad request")
		return
	}
	b.To, b.From, b.FromServer = normCode(b.To), normCode(b.From), normServer(b.FromServer)
	if b.FromServer == "" || len(b.Secret) < 32 {
		fail(w, 400, "Bad request")
		return
	}
	acct.mu.Lock()
	defer acct.mu.Unlock()
	if !acct.feature("friends") {
		fail(w, 403, "This server doesn't take friend requests.")
		return
	}
	x := acct.byCode(b.To)
	if x == nil || x.Disabled {
		fail(w, 404, "Nobody on this server has that friend code.")
		return
	}
	f := x.friend(b.From, b.FromServer)
	if what != "friend" && (f == nil || f.Secret != b.Secret) {
		fail(w, 403, "Not friends.")
		return
	}
	switch what {
	case "friend":
		if f != nil {
			if f.Secret == b.Secret {
				jsonOut(w, 200, map[string]string{"name": x.Display})
				return
			}
			fail(w, 409, "Already asked.")
			return
		}
		pending := 0
		for _, y := range x.Friends {
			if y.State == "incoming" {
				pending++
			}
		}
		if pending >= 50 {
			fail(w, 429, "They have too many friend requests waiting.")
			return
		}
		x.Friends = append(x.Friends, &Friend{Code: b.From, Server: b.FromServer, Name: trunc(b.FromName, 40), State: "incoming", Secret: b.Secret, Since: time.Now().Unix()})
		log.Printf("friends: request for %s from %s@%s", x.Login, b.From, b.FromServer)
		acct.dirty = true
		jsonOut(w, 200, map[string]string{"name": x.Display})
	case "answer":
		if f.State == "outgoing" {
			f.State = "friends"
			f.Since = time.Now().Unix()
		}
		acct.dirty = true
		jsonOut(w, 200, map[string]bool{"ok": true})
	case "remove":
		x.dropFriend(b.From, b.FromServer)
		h.revokeSharesLocked(x.ID, b.From, b.FromServer)
		acct.dirty = true
		jsonOut(w, 200, map[string]bool{"ok": true})
	case "share":
		if f.State != "friends" {
			fail(w, 403, "Not friends yet.")
			return
		}
		rs := b.Share
		rs.FromCode, rs.FromServer = b.From, b.FromServer
		rs.FromName = trunc(rs.FromName, 40)
		x.setShared(rs)
		acct.dirty = true
		jsonOut(w, 200, map[string]bool{"ok": true})
	case "profile":
		if f.State != "friends" {
			fail(w, 403, "Not friends yet.")
			return
		}
		out := h.profileOut(x, false, true)
		delete(out, "id")
		delete(out, "role")
		jsonOut(w, 200, out)
	default:
		fail(w, 404, "Not found")
	}
}

// shareFor: the libraries a share token opens on this server (nil if none)
func shareFor(r *http.Request) *OutShare {
	tok := r.Header.Get("X-SL-Share")
	if tok == "" {
		tok = r.URL.Query().Get("share")
	}
	if len(tok) < 32 {
		return nil
	}
	hash := sha(tok)
	acct.mu.Lock()
	defer acct.mu.Unlock()
	for _, s := range acct.d.Shares {
		if s.TokenHash == hash {
			return s
		}
	}
	return nil
}

// ---------------------------------------------------------------- friends' libraries, through this server

type remoteLibCache struct {
	at   time.Time
	libs []mediaLib
}

var (
	remoteMu   sync.Mutex
	remoteLibs = map[string]remoteLibCache{}
)

// friendLibs: libraries friends share with u, as they should appear in the Watch, Read and Music tabs.
func (h *Hub) friendLibs(u *User, r *http.Request) []mediaLib {
	acct.mu.Lock()
	shares := append([]RemoteShare{}, u.Shared...)
	acct.mu.Unlock()
	out := []mediaLib{}
	for _, rs := range shares {
		var libs []mediaLib
		if rs.FromServer == "" { // a friend on this same server
			for _, id := range rs.Libs {
				if l := h.lib(id); l != nil {
					libs = append(libs, *l)
				}
			}
		} else {
			remoteMu.Lock()
			c, ok := remoteLibs[rs.ID]
			remoteMu.Unlock()
			if !ok || time.Since(c.at) > 5*time.Minute {
				req, _ := http.NewRequest("GET", rs.FromServer+"/hub/media/libs", nil)
				req.Header.Set("X-SL-Share", rs.Token)
				if resp, err := fedClient.Do(req); err == nil {
					var j struct{ Libs []mediaLib }
					if resp.StatusCode == 200 {
						json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&j)
					}
					resp.Body.Close()
					c = remoteLibCache{at: time.Now(), libs: j.Libs}
					remoteMu.Lock()
					remoteLibs[rs.ID] = c
					remoteMu.Unlock()
				}
			}
			libs = c.libs
		}
		for _, l := range libs {
			if !contains(rs.Libs, l.ID) {
				continue
			}
			out = append(out, mediaLib{ID: "r~" + rs.ID + "~" + l.ID, Name: rs.FromName + " · " + l.Name, Kind: l.Kind, From: rs.FromName})
		}
	}
	return out
}

// proxyFriend sends a Watch/Read/Music request for a friend's library on to the friend's
// server, and the answer back. Returns false if lib isn't a friend's library.
func (h *Hub) proxyFriend(w http.ResponseWriter, r *http.Request, u *User, what string) bool {
	lib := r.URL.Query().Get("lib")
	if !strings.HasPrefix(lib, "r~") {
		return false
	}
	parts := strings.SplitN(lib, "~", 3)
	if len(parts) != 3 {
		fail(w, 404, "No such library.")
		return true
	}
	acct.mu.Lock()
	var rs *RemoteShare
	for i := range u.Shared {
		if u.Shared[i].ID == parts[1] {
			x := u.Shared[i]
			rs = &x
		}
	}
	acct.mu.Unlock()
	if rs == nil || !contains(rs.Libs, parts[2]) {
		fail(w, 404, "That library isn't shared with you any more.")
		return true
	}
	if rs.FromServer == "" { // same server: just serve it
		q := r.URL.Query()
		q.Set("lib", parts[2])
		r.URL.RawQuery = q.Encode()
		h.serveMedia(w, r, what)
		return true
	}
	q := r.URL.Query()
	q.Set("lib", parts[2])
	q.Del("key")
	target := rs.FromServer + "/hub/media/" + what + "?" + q.Encode()
	h.forward(w, r, target, rs.Token, "/hub/rhls/"+rs.ID+"/")
	return true
}

// rhls: the pieces of a converted video on a friend's server
// (a video player follows the redirect without the sign-in, so this goes by the share's id,
// which is random, as the converted pieces' own address is)
func (h *Hub) remoteHLS(w http.ResponseWriter, r *http.Request, rest string) {
	id, tail, ok := strings.Cut(rest, "/")
	if !ok || len(id) != 12 {
		http.NotFound(w, r)
		return
	}
	acct.mu.Lock()
	var rs *RemoteShare
	for _, u := range acct.d.Users {
		for i := range u.Shared {
			if u.Shared[i].ID == id {
				x := u.Shared[i]
				rs = &x
			}
		}
	}
	acct.mu.Unlock()
	if rs == nil || rs.FromServer == "" {
		http.NotFound(w, r)
		return
	}
	h.forward(w, r, rs.FromServer+"/hub/hls/"+tail, rs.Token, "/hub/rhls/"+id+"/")
}

var proxyClient = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func (h *Hub) forward(w http.ResponseWriter, r *http.Request, target, token, hlsPrefix string) {
	req, err := http.NewRequestWithContext(r.Context(), r.Method, target, nil)
	if err != nil {
		fail(w, 400, "Bad request")
		return
	}
	for _, k := range []string{"Range", "If-Range", "If-Modified-Since", "If-None-Match", "Accept"} {
		if v := r.Header.Get(k); v != "" {
			req.Header.Set(k, v)
		}
	}
	req.Header.Set("X-SL-Share", token)
	resp, err := proxyClient.Do(req)
	if err != nil {
		fail(w, 502, "Your friend's server didn't answer.")
		return
	}
	defer resp.Body.Close()
	for _, k := range []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "Last-Modified", "ETag", "Cache-Control", "Content-Disposition", "X-Duration", "X-Total"} {
		if v := resp.Header.Get(k); v != "" {
			w.Header().Set(k, v)
		}
	}
	if loc := resp.Header.Get("Location"); loc != "" {
		w.Header().Set("Location", strings.Replace(loc, "/hub/hls/", hlsPrefix, 1))
	}
	w.WriteHeader(resp.StatusCode)
	io.Copy(w, resp.Body)
}
