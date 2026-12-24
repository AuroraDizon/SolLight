package main

/* Terminal: an SSH session in the app (like PuTTY), for the server's admins only, and only while
   Admin › Features › Terminal is on (it starts off). The server itself makes the SSH connection (to
   its own machine, 127.0.0.1:22, unless another host is typed) and passes the keystrokes and the
   screen back and forth over plain requests, so it works the same in the PC app, the phone app and
   a browser. The SSH password is typed each time and never kept anywhere.

   The first time a host is used, its key's fingerprint is remembered (known_hosts.json in the data
   folder); if that host's key ever changes, the hub refuses to connect, as PuTTY warns. */

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

type termSession struct {
	id     string
	owner  string
	title  string
	client *ssh.Client
	sess   *ssh.Session
	stdin  io.WriteCloser

	mu     sync.Mutex
	out    []byte // what the screen hasn't fetched yet (from offset base)
	base   int64
	closed bool
	why    string
	wake   chan struct{}
	seen   time.Time
}

var terms = struct {
	sync.Mutex
	m   map[string]*termSession
	dir string
}{m: map[string]*termSession{}}

const termBuf = 4 << 20 // keep at most this much unfetched output

func termOwner(u *User) (string, bool) {
	acct.mu.Lock()
	defer acct.mu.Unlock()
	if u == nil || !u.is("admin") || !acct.feature("terminal") {
		return "", false
	}
	return "u:" + u.ID, true
}

func (t *termSession) add(b []byte) {
	t.mu.Lock()
	t.out = append(t.out, b...)
	if over := len(t.out) - termBuf; over > 0 { // nobody's reading: drop the oldest
		t.out = append([]byte(nil), t.out[over:]...)
		t.base += int64(over)
	}
	t.mu.Unlock()
	t.poke()
}

func (t *termSession) poke() {
	select {
	case t.wake <- struct{}{}:
	default:
	}
}

func (t *termSession) end(why string) {
	t.mu.Lock()
	if !t.closed {
		t.closed, t.why = true, why
	}
	t.mu.Unlock()
	t.sess.Close()
	t.client.Close()
	t.poke()
}

// known hosts: "host:port" -> "SHA256:..."
func knownHosts() map[string]string {
	m := map[string]string{}
	if b, err := os.ReadFile(filepath.Join(terms.dir, "known_hosts.json")); err == nil {
		json.Unmarshal(b, &m)
	}
	return m
}

func rememberHost(addr, fp string) {
	m := knownHosts()
	m[addr] = fp
	b, _ := json.MarshalIndent(m, "", "  ")
	os.WriteFile(filepath.Join(terms.dir, "known_hosts.json"), b, 0o600)
}


func (h *Hub) terminal(w http.ResponseWriter, r *http.Request, u *User, what string) {
	owner, ok := termOwner(u)
	if !ok {
		fail(w, 403, "The terminal is only for the server's admins, and only while it's switched on in Admin › Features.")
		return
	}
	if r.Method != "POST" {
		fail(w, 405, "POST")
		return
	}
	var b struct {
		ID       string `json:"id"`
		Host     string `json:"host"`
		Port     int    `json:"port"`
		User     string `json:"user"`
		Password string `json:"password"`
		Trust    string `json:"trust"` // the fingerprint the person agreed to, for a new host
		Cols     int    `json:"cols"`
		Rows     int    `json:"rows"`
		At       int64  `json:"at"`
		Data     string `json:"data"` // base64
	}
	if readJSON(r, 1<<20, &b) != nil {
		fail(w, 400, "Bad request")
		return
	}
	if what == "open" {
		h.termOpen(w, owner, b.Host, b.Port, b.User, b.Password, b.Trust, b.Cols, b.Rows)
		return
	}
	terms.Lock()
	t := terms.m[b.ID]
	terms.Unlock()
	if t == nil || t.owner != owner {
		jsonOut(w, 200, map[string]any{"closed": true, "why": "This session has ended."})
		return
	}
	t.mu.Lock()
	t.seen = time.Now()
	t.mu.Unlock()
	switch what {
	case "read":
		deadline := time.After(20 * time.Second)
		for {
			t.mu.Lock()
			if b.At < t.base {
				b.At = t.base
			}
			if n := b.At - t.base; n > 0 && n <= int64(len(t.out)) { // the screen has these: let them go
				t.out = append([]byte(nil), t.out[n:]...)
				t.base = b.At
			}
			if len(t.out) > 0 || t.closed {
				data := base64.StdEncoding.EncodeToString(t.out)
				resp := map[string]any{"data": data, "from": t.base, "next": t.base + int64(len(t.out)), "closed": t.closed && len(t.out) == 0, "why": t.why}
				t.mu.Unlock()
				jsonOut(w, 200, resp)
				return
			}
			t.mu.Unlock()
			select {
			case <-t.wake:
				time.Sleep(15 * time.Millisecond) // gather a little more before answering
			case <-deadline:
				jsonOut(w, 200, map[string]any{"data": "", "from": b.At, "next": b.At})
				return
			case <-r.Context().Done():
				return
			}
		}
	case "write":
		d, err := base64.StdEncoding.DecodeString(b.Data)
		if err != nil {
			fail(w, 400, "Bad request")
			return
		}
		if _, err := t.stdin.Write(d); err != nil {
			t.end("The connection closed.")
		}
		jsonOut(w, 200, map[string]any{"ok": true})
	case "resize":
		if b.Cols > 0 && b.Rows > 0 && b.Cols < 1000 && b.Rows < 500 {
			t.sess.WindowChange(b.Rows, b.Cols)
		}
		jsonOut(w, 200, map[string]any{"ok": true})
	case "close":
		t.end("Closed.")
		terms.Lock()
		delete(terms.m, t.id)
		terms.Unlock()
		jsonOut(w, 200, map[string]any{"ok": true})
	default:
		fail(w, 404, "Not found")
	}
}

func (h *Hub) termOpen(w http.ResponseWriter, owner, host string, port int, user, pw, trust string, cols, rows int) {
	host = strings.TrimSpace(host)
	if host == "" {
		host = "127.0.0.1"
	}
	if port <= 0 || port > 65535 {
		port = 22
	}
	user = strings.TrimSpace(user)
	if user == "" || pw == "" {
		fail(w, 400, "Type your SSH name and password.")
		return
	}
	terms.Lock()
	mine := 0
	for _, t := range terms.m {
		if t.owner == owner {
			mine++
		}
	}
	terms.Unlock()
	if mine >= 8 {
		fail(w, 429, "Eight terminals are open already. Close one first.")
		return
	}
	addr := net.JoinHostPort(host, strconv.Itoa(port))
	var newKey string
	cfg := &ssh.ClientConfig{
		User: user,
		Auth: []ssh.AuthMethod{
			ssh.Password(pw),
			ssh.KeyboardInteractive(func(_, _ string, qs []string, _ []bool) ([]string, error) {
				a := make([]string, len(qs))
				for i := range qs {
					a[i] = pw
				}
				return a, nil
			}),
		},
		Timeout: 12 * time.Second,
		HostKeyCallback: func(_ string, _ net.Addr, key ssh.PublicKey) error {
			fp := ssh.FingerprintSHA256(key)
			known, had := knownHosts()[addr]
			switch {
			case had && known == fp:
				return nil
			case had:
				return errors.New("hostkey-changed:" + known + ":" + fp)
			case isLocalHost(host) || trust == fp:
				rememberHost(addr, fp)
				return nil
			}
			newKey = fp
			return errors.New("hostkey-new")
		},
	}
	client, err := ssh.Dial("tcp", addr, cfg)
	if err != nil {
		msg := err.Error()
		switch {
		case newKey != "":
			jsonOut(w, 200, map[string]any{"trust": newKey, "host": addr})
		case strings.Contains(msg, "hostkey-changed"):
			fail(w, 409, "The key of "+addr+" has CHANGED since last time. That can mean someone is pretending to be it. If you reinstalled that machine, remove it from known_hosts.json in the server's data folder and try again.")
		case strings.Contains(msg, "unable to authenticate"):
			fail(w, 401, "That SSH name and password didn't work.")
		case strings.Contains(msg, "connection refused"):
			fail(w, 502, addr+" isn't running SSH (connection refused). On Ubuntu: sudo apt install openssh-server")
		case strings.Contains(msg, "timeout") || strings.Contains(msg, "no route"):
			fail(w, 504, addr+" didn't answer.")
		default:
			fail(w, 502, "Couldn't connect: "+msg)
		}
		return
	}
	sess, err := client.NewSession()
	if err != nil {
		client.Close()
		fail(w, 502, "The SSH server wouldn't open a session.")
		return
	}
	if cols <= 0 || cols > 1000 {
		cols = 100
	}
	if rows <= 0 || rows > 500 {
		rows = 30
	}
	modes := ssh.TerminalModes{ssh.ECHO: 1, ssh.TTY_OP_ISPEED: 115200, ssh.TTY_OP_OSPEED: 115200}
	if err := sess.RequestPty("xterm-256color", rows, cols, modes); err != nil {
		sess.Close()
		client.Close()
		fail(w, 502, "The SSH server wouldn't give a terminal.")
		return
	}
	stdin, _ := sess.StdinPipe()
	stdout, _ := sess.StdoutPipe()
	stderr, _ := sess.StderrPipe()
	sess.Setenv("COLORTERM", "truecolor")
	if err := sess.Shell(); err != nil {
		sess.Close()
		client.Close()
		fail(w, 502, "The SSH server wouldn't start a shell.")
		return
	}
	shown := host
	if isLocalHost(host) {
		if n, err := os.Hostname(); err == nil && n != "" {
			shown = n
		}
	}
	t := &termSession{id: randHex(12), owner: owner, title: user + "@" + shown, client: client, sess: sess, stdin: stdin, wake: make(chan struct{}, 1), seen: time.Now()}
	pump := func(rd io.Reader) {
		buf := make([]byte, 32<<10)
		for {
			n, err := rd.Read(buf)
			if n > 0 {
				t.add(buf[:n])
			}
			if err != nil {
				return
			}
		}
	}
	go pump(stdout)
	go pump(stderr)
	go func() {
		sess.Wait()
		t.end("The session ended.")
	}()
	go func() { // nobody has looked for a while (the app was closed): hang up
		for range time.Tick(30 * time.Second) {
			t.mu.Lock()
			idle, done := time.Since(t.seen), t.closed
			t.mu.Unlock()
			if done || idle > 2*time.Minute {
				if !done {
					t.end("Closed because the app stopped asking.")
				}
				time.Sleep(time.Minute)
				terms.Lock()
				delete(terms.m, t.id)
				terms.Unlock()
				return
			}
		}
	}()
	terms.Lock()
	terms.m[t.id] = t
	terms.Unlock()
	fpHost := knownHosts()[addr]
	jsonOut(w, 200, map[string]any{"id": t.id, "title": t.title, "hostkey": fpHost})
}
