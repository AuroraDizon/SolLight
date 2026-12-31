package main

/* Accounts, roles, server settings, invites, feedback and (in the Sol Light edition) room access.

   Everyone signs in to a server with a name and password. The first account made on a new
   server becomes its admin. Roles:
     admin      everything: settings, features, roles, invites, libraries, feedback
     moderator  can switch members' accounts off and on, make invites, read feedback,
                and (Sol Light edition) remove people from rooms
     member     the default

   Everything lives in one file, accounts.json, in the server's data folder. Passwords are
   kept only as PBKDF2 hashes; sign-in tokens only as SHA-256 hashes. */

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// edition is "locked" (Sol Light Locked: end-to-end encrypted, home network and Tailscale only)
// or "open" (Sol Light: the server gives out room access, reachable from the internet).
var edition = "locked"

const appVersion = "1.2.0"

// appBuild: when this server was built (tools/stamp.sh), shown in Settings next to the version
const appBuild = "2026-12-31 13:09"

var allFeatures = []string{"forum", "notebook", "journal", "watch", "read", "music", "board", "files",
	"bookmarks", "split", "calls", "voice", "friends", "librarySharing", "linkPreviews", "feedback"}

// features that start switched off on a new server
var featuresOffByDefault = map[string]bool{"files": true}

type Friend struct {
	Code   string `json:"code"`
	Server string `json:"server,omitempty"` // "" = this server
	Name   string `json:"name"`
	State  string `json:"state"` // friends | incoming | outgoing
	Secret string `json:"secret"`
	Since  int64  `json:"since"`
}

// a library shared with this person by a friend (on this server or another)
type RemoteShare struct {
	ID         string   `json:"id"`
	FromCode   string   `json:"fromCode"`
	FromServer string   `json:"fromServer,omitempty"`
	FromName   string   `json:"fromName"`
	Token      string   `json:"token"`
	Libs       []string `json:"libs"` // library ids on their server
}

type User struct {
	ID       string        `json:"id"`
	Login    string        `json:"login"`
	Display  string        `json:"display"`
	Pass     string        `json:"pass"`
	Role     string        `json:"role"`
	Code     string        `json:"code"`
	About    string        `json:"about,omitempty"`
	Avatar   string        `json:"avatar,omitempty"`
	Upload   []string      `json:"upload,omitempty"`
	Disabled bool          `json:"disabled,omitempty"`
	Created  int64         `json:"created"`
	LastSeen int64         `json:"lastSeen,omitempty"`
	Friends  []*Friend     `json:"friends,omitempty"`
	Shared   []RemoteShare `json:"shared,omitempty"`
	// HideHistory: friends don't see what this person watched, listened to and read
	HideHistory bool `json:"hideHistory,omitempty"`
	// the profile page: a status line, links and a banner (its pictures are files in <data>/profiles;
	// Banner is when it last changed, 0 = none)
	Status string        `json:"status,omitempty"`
	Links  []ProfileLink `json:"links,omitempty"`
	Banner int64         `json:"banner,omitempty"`
	// HistoryAll: everyone on this server sees the history too, not only friends (off unless they choose it)
	HistoryAll bool `json:"historyAll,omitempty"`
}

type ProfileLink struct {
	Label string `json:"label,omitempty"`
	URL   string `json:"url"`
}

// a library this server shares out with someone's friend
type OutShare struct {
	ID           string   `json:"id"`
	TokenHash    string   `json:"tokenHash"`
	Owner        string   `json:"owner"` // user id
	FriendCode   string   `json:"friendCode"`
	FriendServer string   `json:"friendServer,omitempty"`
	Libs         []string `json:"libs"`
	Made         int64    `json:"made"`
}

type Invite struct {
	Code    string `json:"code"`
	By      string `json:"by"`
	Made    int64  `json:"made"`
	Uses    int    `json:"uses"`
	MaxUses int    `json:"maxUses"`
	Expires int64  `json:"expires"`
	Role    string `json:"role,omitempty"`
}

type Feedback struct {
	ID       string `json:"id"`
	User     string `json:"user"`
	Name     string `json:"name"`
	Kind     string `json:"kind"` // problem | idea
	Text     string `json:"text"`
	Version  string `json:"version"`
	Platform string `json:"platform"`
	At       int64  `json:"at"`
	Done     bool   `json:"done,omitempty"`
}

// RoomInfo: what the server knows about a room. In the Locked edition only the id, who made it
// and who has used it; in the Sol Light edition also its name, its phrase and its members.
type RoomInfo struct {
	ID      string   `json:"id"`
	Name    string   `json:"name,omitempty"`
	Phrase  string   `json:"phrase,omitempty"`
	Owner   string   `json:"owner,omitempty"`
	Members []string `json:"members,omitempty"`
	Made    int64    `json:"made"`
}

type Settings struct {
	Name          string          `json:"name"`
	Registration  string          `json:"registration"` // open | invite | closed
	Features      map[string]bool `json:"features"`
	PruneImages   int             `json:"pruneImagesDays"` // 0 = keep forever
	PruneFiles    int             `json:"pruneFilesDays"`
	MaxMB         int64           `json:"maxMB"`      // largest file people can send; -1 for no limit
	PublicURL     string          `json:"publicURL"`  // how friends on other servers reach this one
	UpdateRepo    string          `json:"updateRepo"` // "owner/repo" on GitHub
	MembersShare  bool            `json:"membersShare"`
	MembersRooms  bool            `json:"membersRooms"` // Sol Light edition: members may start rooms
	MenusOnly     bool            `json:"menusOnly"`    // Watch shows only the menus admins made, no plain folders
	Motd          string          `json:"motd,omitempty"`
	VoiceChannels []string        `json:"voiceChannels"`
	GifKey        string          `json:"gifKey,omitempty"`    // the admin's own GIPHY key: GIF search is off without one
	GifRating     string          `json:"gifRating,omitempty"` // g | pg | pg-13 | r
}

type session struct {
	User string `json:"user"`
	Made int64  `json:"made"`
	Last int64  `json:"last"`
	Dev  string `json:"dev,omitempty"`
}

type accountData struct {
	Settings Settings             `json:"settings"`
	Users    []*User              `json:"users"`
	Sessions map[string]*session  `json:"sessions"`
	Invites  []*Invite            `json:"invites"`
	Feedback []*Feedback          `json:"feedback"`
	Shares   []*OutShare          `json:"shares"`
	Rooms    map[string]*RoomInfo `json:"rooms"`
	// media folders added in the admin panel
	Libraries []*LibSetting `json:"libraries,omitempty"`
}

type Accounts struct {
	mu    sync.Mutex
	file  string
	d     accountData
	fails map[string][]time.Time
	turn  map[string]time.Time // when an address that keeps getting it wrong may try again
	dirty bool
}

var acct *Accounts

func defaultSettings() Settings {
	f := map[string]bool{}
	for _, x := range allFeatures {
		f[x] = !featuresOffByDefault[x]
	}
	return Settings{Name: "Sol Light", Registration: "invite", Features: f, MaxMB: 1024, PruneImages: 0, PruneFiles: 0,
		UpdateRepo: "AuroraDizon/SolLight", MembersShare: false, MembersRooms: true, VoiceChannels: []string{"Lobby", "Games", "Quiet room"}}
}

func openAccounts(dir string) *Accounts {
	a := &Accounts{file: filepath.Join(dir, "accounts.json"), fails: map[string][]time.Time{}, turn: map[string]time.Time{}}
	a.d.Settings = defaultSettings()
	if b, err := os.ReadFile(a.file); err == nil {
		if err := json.Unmarshal(b, &a.d); err != nil {
			log.Fatalf("accounts.json can't be read: %v", err)
		}
	}
	def := defaultSettings()
	if a.d.Settings.Features == nil {
		a.d.Settings.Features = map[string]bool{}
	}
	for k, v := range def.Features { // features added in newer versions
		if _, ok := a.d.Settings.Features[k]; !ok {
			a.d.Settings.Features[k] = v
		}
	}
	a.d.Settings.Features["terminal"] = false // taken out after 1.0.3; older apps still ask, and show it unless told no
	if a.d.Settings.Registration == "" {
		a.d.Settings.Registration = "invite"
	}
	if a.d.Settings.MaxMB == 0 || a.d.Settings.MaxMB < -1 {
		a.d.Settings.MaxMB = 100
	}
	if a.d.Settings.VoiceChannels == nil {
		a.d.Settings.VoiceChannels = def.VoiceChannels
	}
	if a.d.Sessions == nil {
		a.d.Sessions = map[string]*session{}
	}
	if a.d.Rooms == nil {
		a.d.Rooms = map[string]*RoomInfo{}
	}
	go func() {
		for range time.Tick(20 * time.Second) {
			a.mu.Lock()
			if a.dirty {
				a.saveLocked()
			}
			a.mu.Unlock()
		}
	}()
	return a
}

func (a *Accounts) saveLocked() {
	b, _ := json.MarshalIndent(&a.d, "", " ")
	if err := writeAtomic(a.file, b); err != nil {
		log.Printf("couldn't save accounts: %v", err)
		return
	}
	a.dirty = false
}

// ---------------------------------------------------------------- passwords and tokens

func hashPass(pw string) string {
	salt := make([]byte, 16)
	rand.Read(salt)
	k, _ := pbkdf2.Key(sha256.New, pw, salt, 210000, 32)
	return "pbkdf2$210000$" + base64.RawStdEncoding.EncodeToString(salt) + "$" + base64.RawStdEncoding.EncodeToString(k)
}

func checkPass(stored, pw string) bool {
	p := strings.Split(stored, "$")
	if len(p) != 4 || p[0] != "pbkdf2" {
		return false
	}
	n, _ := strconv.Atoi(p[1])
	salt, e1 := base64.RawStdEncoding.DecodeString(p[2])
	want, e2 := base64.RawStdEncoding.DecodeString(p[3])
	if e1 != nil || e2 != nil || n < 1000 {
		return false
	}
	k, _ := pbkdf2.Key(sha256.New, pw, salt, n, len(want))
	return subtle.ConstantTimeCompare(k, want) == 1
}

func sha(s string) string { x := sha256.Sum256([]byte(s)); return hex.EncodeToString(x[:]) }

const codeChars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

func newCode(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	out := make([]byte, n)
	for i := range b {
		out[i] = codeChars[int(b[i])%len(codeChars)]
	}
	return string(out)
}

func (a *Accounts) newFriendCode() string {
	for {
		c := newCode(4) + "-" + newCode(4)
		if a.byCode(c) == nil {
			return c
		}
	}
}

// ---------------------------------------------------------------- lookups (hold a.mu)

func (a *Accounts) byID(id string) *User {
	for _, u := range a.d.Users {
		if u.ID == id {
			return u
		}
	}
	return nil
}
func (a *Accounts) byLogin(l string) *User {
	l = strings.ToLower(strings.TrimSpace(l))
	for _, u := range a.d.Users {
		if u.Login == l {
			return u
		}
	}
	return nil
}
func (a *Accounts) byCode(c string) *User {
	c = normCode(c)
	for _, u := range a.d.Users {
		if u.Code == c {
			return u
		}
	}
	return nil
}

func normCode(c string) string {
	c = strings.ToUpper(strings.TrimSpace(c))
	c = strings.ReplaceAll(c, " ", "")
	if len(c) == 8 && !strings.Contains(c, "-") {
		c = c[:4] + "-" + c[4:]
	}
	return c
}

func (a *Accounts) feature(f string) bool { return a.d.Settings.Features[f] }

// userFor: the signed-in account making this request, or nil.
func (a *Accounts) userFor(r *http.Request) *User {
	tok := r.Header.Get("X-SL-Session")
	if tok == "" {
		tok = r.URL.Query().Get("key")
	}
	if len(tok) < 20 {
		return nil
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	s := a.d.Sessions[sha(tok)]
	if s == nil {
		return nil
	}
	if time.Now().Unix()-s.Last > 120*24*3600 { // a device not used for four months signs in again
		delete(a.d.Sessions, sha(tok))
		a.dirty = true
		return nil
	}
	u := a.byID(s.User)
	if u == nil || u.Disabled {
		return nil
	}
	now := time.Now().Unix()
	if now-s.Last > 300 {
		s.Last = now
		u.LastSeen = now
		a.dirty = true
	}
	return u
}

func roleRank(r string) int {
	switch r {
	case "admin":
		return 3
	case "moderator":
		return 2
	}
	return 1
}

func (u *User) is(role string) bool { return u != nil && roleRank(u.Role) >= roleRank(role) }

// manages: admins, and managers: people who look after the media without being admins. A manager
// may choose cover and library pictures, and arrange
// the Watch menus, and nothing else an admin can (otherwise they're like a member: rank 1).
func (u *User) manages() bool { return u != nil && (u.Role == "manager" || u.is("admin")) }

// ---------------------------------------------------------------- what the app sees about people

type publicUser struct {
	ID          string        `json:"id"`
	Login       string        `json:"login"`
	Display     string        `json:"display"`
	Role        string        `json:"role"`
	Code        string        `json:"code"`
	About       string        `json:"about,omitempty"`
	Avatar      string        `json:"avatar,omitempty"`
	Disabled    bool          `json:"disabled,omitempty"`
	Created     int64         `json:"created"`
	LastSeen    int64         `json:"lastSeen,omitempty"`
	Upload      []string      `json:"upload,omitempty"`
	HideHistory bool          `json:"hideHistory,omitempty"`
	Status      string        `json:"status,omitempty"`
	Links       []ProfileLink `json:"links,omitempty"`
	Banner      int64         `json:"banner,omitempty"`
	HistoryAll  bool          `json:"historyAll,omitempty"`
}

func (u *User) public() publicUser {
	return publicUser{ID: u.ID, Login: u.Login, Display: u.Display, Role: u.Role, Code: u.Code, About: u.About, Avatar: u.Avatar,
		Disabled: u.Disabled, Created: u.Created, LastSeen: u.LastSeen, Upload: u.Upload, HideHistory: u.HideHistory,
		Status: u.Status, Links: u.Links, Banner: u.Banner, HistoryAll: u.HistoryAll}
}

// ---------------------------------------------------------------- HTTP

var reLogin = regexp.MustCompile(`^[a-z0-9_.\-]{2,32}$`)

func clientIP(r *http.Request) string {
	h, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return h
}

// pause: nobody is locked out for getting a password wrong. After five wrong ones from one address in
// ten minutes each further try only takes longer, 15 seconds at most and one after the other, so that a
// program can't race through a list of passwords. false: far too many are waiting already.
func (a *Accounts) pause(ip string) (time.Duration, bool) {
	now := time.Now()
	cut := now.Add(-10 * time.Minute)
	keep := a.fails[ip][:0]
	for _, t := range a.fails[ip] {
		if t.After(cut) {
			keep = append(keep, t)
		}
	}
	a.fails[ip] = keep
	if len(keep) < 5 {
		delete(a.turn, ip)
		return 0, true
	}
	wait := 15 * time.Second
	if n := len(keep) - 5; n < 4 {
		wait = time.Second << n
	}
	at := a.turn[ip]
	if at.Before(now) {
		at = now
	}
	at = at.Add(wait)
	if at.Sub(now) > 45*time.Second {
		return 0, false
	}
	a.turn[ip] = at
	return at.Sub(now), true
}

// waitTurn does the waiting. The caller holds the lock; it's let go meanwhile, so others can sign in.
func (a *Accounts) waitTurn(w http.ResponseWriter, ip string) bool {
	d, ok := a.pause(ip)
	if !ok {
		fail(w, 429, "Too many tries at once. Wait a few seconds and try again.")
		return false
	}
	if d > 0 {
		a.mu.Unlock()
		time.Sleep(d)
		a.mu.Lock()
	}
	return true
}

func (a *Accounts) newSession(u *User, dev string) string {
	tok := "sl-" + randHex(24)
	now := time.Now().Unix()
	a.d.Sessions[sha(tok)] = &session{User: u.ID, Made: now, Last: now, Dev: dev}
	u.LastSeen = now
	a.dirty = true
	a.saveLocked()
	return tok
}

// config: what anyone (signed in or not) may know about this server
func (h *Hub) config(w http.ResponseWriter, r *http.Request) {
	acct.mu.Lock()
	s := acct.d.Settings
	first := len(acct.d.Users) == 0
	out := map[string]any{"app": "sollight-server", "version": appVersion, "build": appBuild, "edition": edition, "name": s.Name,
		"registration": s.Registration, "firstRun": first, "setupCode": first && needsSetupCode(r), "features": s.Features, "maxMB": s.MaxMB, "motd": s.Motd,
		"noVideoInChat": true, "pruneImagesDays": s.PruneImages, "pruneFilesDays": s.PruneFiles,
		"voiceChannels": s.VoiceChannels, "updateRepo": s.UpdateRepo, "membersRooms": s.MembersRooms, "membersShare": s.MembersShare, "menusOnly": s.MenusOnly, "gifs": s.GifKey != ""}
	acct.mu.Unlock()
	jsonOut(w, 200, out)
}

// The first account becomes the admin, so a new server reachable from the internet could be taken
// by whoever finds it first. In Sol Light Locked, from anywhere but the server computer itself (and
// in Sol Light, from outside its home network), that first account needs the setup code the server prints when it starts with no accounts (and
// keeps in <data>/setup-code.txt). Requests passed on by a reverse proxy always need it.
var setupCode string

func newSetupCode() string {
	const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	b := make([]byte, 8)
	rand.Read(b)
	for i := range b {
		b[i] = abc[int(b[i])%len(abc)]
	}
	return string(b[:4]) + "-" + string(b[4:])
}

// needsSetupCode: the first account is being made from somewhere that must show the code
func needsSetupCode(r *http.Request) bool {
	proxied := r.Header.Get("X-Forwarded-For") != "" || r.Header.Get("X-Real-IP") != "" || r.Header.Get("Forwarded") != ""
	if proxied {
		return true
	}
	if edition == "locked" { // Locked is the locked-down one: only the server computer itself goes without
		host, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			host = r.RemoteAddr
		}
		ip := net.ParseIP(host)
		return ip == nil || !ip.IsLoopback()
	}
	return !homeOrTailnet(r.RemoteAddr)
}

func (h *Hub) register(w http.ResponseWriter, r *http.Request) {
	var b struct{ Login, Password, Display, Invite, Device string }
	if readJSON(r, 64<<10, &b) != nil {
		fail(w, 400, "Bad request")
		return
	}
	login := strings.ToLower(strings.TrimSpace(b.Login))
	if !reLogin.MatchString(login) {
		fail(w, 400, "User names are 2 to 32 letters, numbers, dots, dashes or underscores.")
		return
	}
	if len(b.Password) < 8 {
		fail(w, 400, "Passwords need at least 8 characters.")
		return
	}
	display := strings.TrimSpace(b.Display)
	if display == "" {
		display = b.Login
	}
	if len([]rune(display)) > 40 {
		display = string([]rune(display)[:40])
	}
	acct.mu.Lock()
	defer acct.mu.Unlock()
	first := len(acct.d.Users) == 0
	role := "member"
	var inv *Invite
	if first {
		role = "admin"
		if needsSetupCode(r) {
			if !acct.waitTurn(w, clientIP(r)) {
				return
			}
			if len(acct.d.Users) > 0 { // somebody else was first meanwhile
				fail(w, 409, "This server has its first account now. Try again.")
				return
			}
			if setupCode == "" || subtle.ConstantTimeCompare([]byte(strings.ToUpper(strings.TrimSpace(b.Invite))), []byte(setupCode)) != 1 {
				acct.fails[clientIP(r)] = append(acct.fails[clientIP(r)], time.Now())
				fail(w, 403, "The first account needs the setup code. The server shows it when it starts, and keeps it in setup-code.txt in its data folder.")
				return
			}
		}
	} else {
		switch acct.d.Settings.Registration {
		case "closed":
			fail(w, 403, "This server isn't taking new accounts. Ask its admin.")
			return
		case "invite":
			code := strings.ToUpper(strings.TrimSpace(b.Invite))
			for _, x := range acct.d.Invites {
				if x.Code == code && (x.MaxUses == 0 || x.Uses < x.MaxUses) && (x.Expires == 0 || x.Expires > time.Now().Unix()) {
					inv = x
				}
			}
			if inv == nil {
				fail(w, 403, "That invite code isn't right, or it has been used up.")
				return
			}
			if inv.Role == "moderator" {
				role = "moderator"
			}
		}
	}
	if acct.byLogin(login) != nil {
		fail(w, 409, "Someone already has that user name.")
		return
	}
	u := &User{ID: randHex(8), Login: login, Display: display, Pass: hashPass(b.Password), Role: role, Code: acct.newFriendCode(), Created: time.Now().Unix()}
	acct.d.Users = append(acct.d.Users, u)
	if inv != nil {
		inv.Uses++
	}
	log.Printf("accounts: new %s %q", role, login)
	if first {
		setupCode = ""
		os.Remove(filepath.Join(filepath.Dir(acct.file), "setup-code.txt"))
	}
	tok := acct.newSession(u, b.Device)
	jsonOut(w, 200, map[string]any{"token": tok, "me": u.public()})
}

func (h *Hub) login(w http.ResponseWriter, r *http.Request) {
	var b struct{ Login, Password, Device string }
	if readJSON(r, 64<<10, &b) != nil {
		fail(w, 400, "Bad request")
		return
	}
	ip := clientIP(r)
	acct.mu.Lock()
	if !acct.waitTurn(w, ip) {
		acct.mu.Unlock()
		return
	}
	u := acct.byLogin(b.Login)
	if u == nil || !checkPass(u.Pass, b.Password) {
		acct.fails[ip] = append(acct.fails[ip], time.Now())
		acct.mu.Unlock()
		time.Sleep(400 * time.Millisecond)
		fail(w, 403, "That user name and password don't match.")
		return
	}
	if u.Disabled {
		acct.mu.Unlock()
		fail(w, 403, "This account has been switched off by the server's admin.")
		return
	}
	tok := acct.newSession(u, b.Device)
	me := u.public()
	acct.mu.Unlock()
	jsonOut(w, 200, map[string]any{"token": tok, "me": me})
}

func (h *Hub) logout(w http.ResponseWriter, r *http.Request) {
	tok := r.Header.Get("X-SL-Session")
	acct.mu.Lock()
	delete(acct.d.Sessions, sha(tok))
	acct.dirty = true
	acct.mu.Unlock()
	jsonOut(w, 200, map[string]bool{"ok": true})
}

// me: GET your own account; POST to change your name, picture, about text or password
func (h *Hub) me(w http.ResponseWriter, r *http.Request, u *User) {
	if r.Method == "POST" {
		var b struct {
			Display, About, Avatar *string
			Password, NewPassword  string
			HideHistory            *bool
			HistoryAll             *bool
			Status                 *string
			Links                  *[]ProfileLink
			Banner, BannerSmall    *string // data: pictures, made in the app (wide and small); "" takes it away
		}
		if readJSON(r, 2<<20, &b) != nil {
			fail(w, 400, "Bad request")
			return
		}
		acct.mu.Lock()
		if b.Display != nil && strings.TrimSpace(*b.Display) != "" {
			u.Display = trunc(strings.TrimSpace(*b.Display), 40)
		}
		if b.About != nil {
			u.About = trunc(*b.About, 600)
		}
		if b.Avatar != nil && len(*b.Avatar) < 200<<10 && (*b.Avatar == "" || strings.HasPrefix(*b.Avatar, "data:image/")) {
			u.Avatar = *b.Avatar
		}
		if b.HideHistory != nil {
			u.HideHistory = *b.HideHistory
		}
		if b.HistoryAll != nil {
			u.HistoryAll = *b.HistoryAll
		}
		if b.Status != nil {
			u.Status = trunc(strings.TrimSpace(*b.Status), 140)
		}
		if b.Links != nil {
			u.Links = cleanLinks(*b.Links)
		}
		if b.Banner != nil {
			small := ""
			if b.BannerSmall != nil {
				small = *b.BannerSmall
			}
			if err := h.setBanner(u, *b.Banner, small); err != nil {
				acct.mu.Unlock()
				fail(w, 400, err.Error())
				return
			}
		}
		if b.NewPassword != "" {
			if !checkPass(u.Pass, b.Password) {
				acct.mu.Unlock()
				fail(w, 403, "Your current password isn't right.")
				return
			}
			if len(b.NewPassword) < 8 {
				acct.mu.Unlock()
				fail(w, 400, "Passwords need at least 8 characters.")
				return
			}
			u.Pass = hashPass(b.NewPassword)
			// a new password signs out every other device (someone else may have had the old one)
			keep := sha(r.Header.Get("X-SL-Session"))
			for k, s := range acct.d.Sessions {
				if s.User == u.ID && k != keep {
					delete(acct.d.Sessions, k)
				}
			}
		}
		acct.dirty = true
		acct.saveLocked()
		acct.mu.Unlock()
	}
	acct.mu.Lock()
	out := u.public()
	acct.mu.Unlock()
	jsonOut(w, 200, map[string]any{"me": out, "server": publicURL(r)})
}

func trunc(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

// people: everyone on this server, for picking whom to invite to a room
func (h *Hub) people(w http.ResponseWriter, r *http.Request, u *User) {
	acct.mu.Lock()
	out := []map[string]any{}
	for _, x := range acct.d.Users {
		if x.Disabled {
			continue
		}
		out = append(out, map[string]any{"id": x.ID, "display": x.Display, "login": x.Login, "avatar": x.Avatar, "role": x.Role})
	}
	acct.mu.Unlock()
	jsonOut(w, 200, map[string]any{"people": out})
}

func (h *Hub) feedback(w http.ResponseWriter, r *http.Request, u *User) {
	var b struct{ Kind, Text, Version, Platform string }
	if readJSON(r, 64<<10, &b) != nil || strings.TrimSpace(b.Text) == "" {
		fail(w, 400, "Write something first.")
		return
	}
	if b.Kind != "idea" {
		b.Kind = "problem"
	}
	acct.mu.Lock()
	if !acct.feature("feedback") {
		acct.mu.Unlock()
		fail(w, 403, "Feedback is switched off on this server.")
		return
	}
	acct.d.Feedback = append(acct.d.Feedback, &Feedback{ID: randHex(6), User: u.ID, Name: u.Display, Kind: b.Kind, Text: trunc(b.Text, 5000),
		Version: trunc(b.Version, 40), Platform: trunc(b.Platform, 200), At: time.Now().Unix()})
	if len(acct.d.Feedback) > 2000 {
		acct.d.Feedback = acct.d.Feedback[len(acct.d.Feedback)-2000:]
	}
	acct.dirty = true
	acct.mu.Unlock()
	jsonOut(w, 200, map[string]bool{"ok": true})
}

// ---------------------------------------------------------------- admin and moderator tools

func (h *Hub) admin(w http.ResponseWriter, r *http.Request, u *User, what string) {
	if !u.is("moderator") {
		fail(w, 403, "Only the server's admins and moderators can do that.")
		return
	}
	adminOnly := func() bool {
		if !u.is("admin") {
			fail(w, 403, "Only the server's admins can do that.")
			return false
		}
		return true
	}
	acct.mu.Lock()
	defer acct.mu.Unlock()
	switch what {
	case "state":
		users := []publicUser{}
		for _, x := range acct.d.Users {
			users = append(users, x.public())
		}
		sort.Slice(users, func(i, j int) bool { return users[i].Created < users[j].Created })
		fb := append([]*Feedback{}, acct.d.Feedback...)
		sort.Slice(fb, func(i, j int) bool { return fb[i].At > fb[j].At })
		rooms := []map[string]any{}
		for _, x := range acct.d.Rooms {
			rooms = append(rooms, map[string]any{"id": x.ID, "name": x.Name, "members": len(x.Members), "made": x.Made})
		}
		libs := []map[string]any{}
		for _, l := range h.libList() {
			libs = append(libs, map[string]any{"id": l.ID, "name": l.Name, "kind": l.Kind, "upload": l.Upload})
		}
		h.mu.Lock()
		blobMB := h.blobBytes() >> 20
		h.mu.Unlock()
		jsonOut(w, 200, map[string]any{"settings": acct.d.Settings, "users": users, "invites": acct.d.Invites, "feedback": fb,
			"rooms": rooms, "libs": libs, "edition": edition, "version": appVersion, "build": appBuild, "storedMB": blobMB, "allFeatures": allFeatures,
			"you": u.Role, "media": h.libState()})
	case "settings":
		if !adminOnly() {
			return
		}
		var s Settings
		if readJSON(r, 64<<10, &s) != nil {
			fail(w, 400, "Bad request")
			return
		}
		if s.Registration != "open" && s.Registration != "invite" && s.Registration != "closed" {
			s.Registration = "invite"
		}
		if s.MaxMB != -1 && (s.MaxMB < 1 || s.MaxMB > 1<<20) { // -1: no limit
			s.MaxMB = 100
		}
		if s.PruneImages < 0 {
			s.PruneImages = 0
		}
		if s.PruneFiles < 0 {
			s.PruneFiles = 0
		}
		s.Name = trunc(strings.TrimSpace(s.Name), 60)
		if s.Name == "" {
			s.Name = "Sol Light"
		}
		s.PublicURL = strings.TrimRight(strings.TrimSpace(s.PublicURL), "/")
		s.UpdateRepo = strings.Trim(strings.TrimSpace(s.UpdateRepo), "/")
		s.Motd = trunc(s.Motd, 500)
		s.GifKey = trunc(strings.TrimSpace(s.GifKey), 100)
		if s.GifRating != "g" && s.GifRating != "pg" && s.GifRating != "r" {
			s.GifRating = "pg-13"
		}
		ch := []string{}
		for _, c := range s.VoiceChannels {
			if c = trunc(strings.TrimSpace(c), 40); c != "" && len(ch) < 30 {
				ch = append(ch, c)
			}
		}
		s.VoiceChannels = ch
		f := map[string]bool{}
		for _, k := range allFeatures {
			f[k] = s.Features[k]
		}
		f["terminal"] = false // for older apps, as above
		s.Features = f
		acct.d.Settings = s
		h.maxMB = s.MaxMB
		acct.dirty = true
		acct.saveLocked()
		jsonOut(w, 200, map[string]bool{"ok": true})
	case "user":
		var b struct {
			ID, Role, Password string
			Disabled           *bool
			Upload             []string
			Delete             bool
		}
		if readJSON(r, 64<<10, &b) != nil {
			fail(w, 400, "Bad request")
			return
		}
		x := acct.byID(b.ID)
		if x == nil {
			fail(w, 404, "No such account.")
			return
		}
		// moderators may only switch members on and off
		if !u.is("admin") && (b.Role != "" || b.Password != "" || b.Upload != nil || b.Delete || x.is("moderator") || x.Role == "manager") {
			fail(w, 403, "Only the server's admins can do that.")
			return
		}
		if x.ID == u.ID && (b.Role != "" && b.Role != "admin" || b.Delete || (b.Disabled != nil && *b.Disabled)) {
			fail(w, 400, "You can't take away your own admin account. Make someone else an admin first.")
			return
		}
		if b.Role == "admin" || b.Role == "moderator" || b.Role == "manager" || b.Role == "member" {
			x.Role = b.Role
		}
		if b.Disabled != nil {
			x.Disabled = *b.Disabled
			if x.Disabled {
				for k, s := range acct.d.Sessions {
					if s.User == x.ID {
						delete(acct.d.Sessions, k)
					}
				}
			}
		}
		if b.Upload != nil {
			x.Upload = b.Upload
		}
		if b.Password != "" {
			if len(b.Password) < 8 {
				fail(w, 400, "Passwords need at least 8 characters.")
				return
			}
			x.Pass = hashPass(b.Password)
			for k, s := range acct.d.Sessions {
				if s.User == x.ID {
					delete(acct.d.Sessions, k)
				}
			}
		}
		if b.Delete {
			out := acct.d.Users[:0]
			for _, y := range acct.d.Users {
				if y.ID != x.ID {
					out = append(out, y)
				}
			}
			acct.d.Users = out
			for k, s := range acct.d.Sessions {
				if s.User == x.ID {
					delete(acct.d.Sessions, k)
				}
			}
		}
		acct.dirty = true
		acct.saveLocked()
		jsonOut(w, 200, map[string]bool{"ok": true})
	case "invite":
		var b struct {
			MaxUses int
			Days    int
			Role    string
			Delete  string
		}
		readJSON(r, 4096, &b)
		if b.Delete != "" {
			out := acct.d.Invites[:0]
			for _, x := range acct.d.Invites {
				if x.Code != b.Delete {
					out = append(out, x)
				}
			}
			acct.d.Invites = out
		} else {
			if b.Role == "moderator" && !u.is("admin") {
				b.Role = ""
			}
			inv := &Invite{Code: newCode(4) + "-" + newCode(4), By: u.Display, Made: time.Now().Unix(), MaxUses: b.MaxUses, Role: b.Role}
			if b.Days > 0 {
				inv.Expires = time.Now().Add(time.Duration(b.Days) * 24 * time.Hour).Unix()
			}
			acct.d.Invites = append(acct.d.Invites, inv)
		}
		acct.dirty = true
		acct.saveLocked()
		jsonOut(w, 200, map[string]any{"ok": true, "invites": acct.d.Invites})
	case "feedback":
		var b struct {
			ID     string
			Done   bool
			Delete bool
		}
		readJSON(r, 4096, &b)
		out := acct.d.Feedback[:0]
		for _, f := range acct.d.Feedback {
			if f.ID == b.ID {
				if b.Delete {
					continue
				}
				f.Done = b.Done
			}
			out = append(out, f)
		}
		acct.d.Feedback = out
		acct.dirty = true
		jsonOut(w, 200, map[string]bool{"ok": true})
	case "libs":
		if !adminOnly() {
			return
		}
		h.adminLibs(w, r)
	case "datadir":
		if !adminOnly() {
			return
		}
		h.adminDataDir(w, r)
	case "prune":
		if !adminOnly() {
			return
		}
		s := acct.d.Settings
		go func() {
			n := h.prune(s.PruneImages, s.PruneFiles)
			log.Printf("prune: removed %d files", n)
		}()
		jsonOut(w, 200, map[string]bool{"ok": true})
	default:
		fail(w, 404, "Not found")
	}
}

// publicURL is how other servers (and friends) reach this one.
func publicURL(r *http.Request) string {
	acct.mu.Lock()
	u := acct.d.Settings.PublicURL
	acct.mu.Unlock()
	if u != "" {
		return u
	}
	if r == nil {
		return ""
	}
	if serverDomain != "" {
		return "https://" + strings.Split(serverDomain, ",")[0]
	}
	scheme := "http"
	if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	host := r.Host
	// opened on the server's own computer: "localhost" means nothing to anyone else, so use an
	// address others can reach (Tailscale first, then the home network)
	if h, port, err := net.SplitHostPort(host); err == nil && isLocalHost(h) {
		if ip := reachableIP(); ip != "" {
			host = net.JoinHostPort(ip, port)
		}
	} else if err != nil && isLocalHost(host) {
		if ip := reachableIP(); ip != "" {
			host = ip
		}
	}
	return scheme + "://" + host
}

// serverDomain: --domain, when the server has one.
var serverDomain string

func isLocalHost(h string) bool {
	h = strings.ToLower(strings.Trim(h, "[]"))
	if h == "localhost" || strings.HasSuffix(h, ".localhost") {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && (ip.IsLoopback() || ip.IsUnspecified())
}

// reachableIP: this computer's Tailscale address if it has one, otherwise its home network one.
func reachableIP() string {
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return ""
	}
	_, cgnat, _ := net.ParseCIDR("100.64.0.0/10")
	lan := ""
	for _, a := range addrs {
		n, ok := a.(*net.IPNet)
		if !ok || n.IP.To4() == nil || n.IP.IsLoopback() {
			continue
		}
		if cgnat.Contains(n.IP) {
			return n.IP.String()
		}
		if lan == "" && n.IP.IsPrivate() {
			lan = n.IP.String()
		}
	}
	return lan
}

// addressIsPrivate: friends on other servers can only reach this address over the same home
// network or tailnet.
func addressIsPrivate(u string) bool {
	h := u
	if i := strings.Index(h, "://"); i >= 0 {
		h = h[i+3:]
	}
	if hh, _, err := net.SplitHostPort(h); err == nil {
		h = hh
	}
	h = strings.Trim(h, "[]/")
	if isLocalHost(h) || strings.HasSuffix(h, ".ts.net") {
		return true
	}
	ip := net.ParseIP(h)
	_, cgnat, _ := net.ParseCIDR("100.64.0.0/10")
	return ip != nil && (ip.IsPrivate() || cgnat.Contains(ip) || !ip.IsGlobalUnicast())
}

// resetAdmin: --reset-password for when the admin forgets theirs.
func resetPasswordCommand(dir, login, pw string) {
	a := openAccounts(dir)
	a.mu.Lock()
	defer a.mu.Unlock()
	u := a.byLogin(login)
	if u == nil {
		fmt.Fprintln(os.Stderr, "No account called", login)
		os.Exit(1)
	}
	u.Pass = hashPass(pw)
	u.Disabled = false
	for k, s := range a.d.Sessions {
		if s.User == u.ID {
			delete(a.d.Sessions, k)
		}
	}
	a.saveLocked()
	fmt.Println("New password set for", login+". Restart the server if it's running.")
}
