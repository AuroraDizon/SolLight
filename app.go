package main

import (
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

//go:embed web
var webFS embed.FS

func serveStatic(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(r.URL.Path, "/")
	if name == "" {
		name = "index.html"
	}
	if strings.Contains(name, "..") {
		http.NotFound(w, r)
		return
	}
	b, err := fs.ReadFile(webFS, "web/"+name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	ct := mime.TypeByExtension(filepath.Ext(name))
	// Sol Light's pages can't be shown inside another site's page (tricking clicks)
	w.Header().Set("X-Frame-Options", "SAMEORIGIN")
	w.Header().Set("Content-Security-Policy", "frame-ancestors 'self'")
	w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
	if strings.HasSuffix(name, ".mjs") {
		ct = "text/javascript; charset=utf-8"
	}
	if strings.HasSuffix(name, ".webmanifest") {
		ct = "application/manifest+json"
	}
	if ct == "" {
		ct = "application/octet-stream"
	}
	w.Header().Set("Content-Type", ct)
	if strings.HasPrefix(name, "fonts/") {
		w.Header().Set("Cache-Control", "max-age=31536000")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Write(b)
}

// ------------------------------------------------------------------ desktop mode

type DeskCfg struct {
	DeviceKey   string     `json:"deviceKey"`
	UIPort      int        `json:"uiPort"`
	KeepRunning bool       `json:"keepRunning"`
	Startup     bool       `json:"startWithWindows"`
	Games       bool       `json:"shareGames"`
	Media       bool       `json:"shareMedia"`
	PCFolders   []fileRoot `json:"pcFolders,omitempty"` // this PC's folders shown in Server files (pcfiles.go)
	// WindowBrowser: which browser shows Sol Light's window ("" = the usual: Edge on Windows)
	WindowBrowser string `json:"windowBrowser,omitempty"`
}

type Desk struct {
	mu                 sync.Mutex
	dir                string
	cfg                DeskCfg
	token              string
	exe                string
	uiLast             time.Time
	updated, updFailed string // one-click updates: just updated to / went back from this version
	updMarked          bool
	win                *winProc  // the window's browser, while it's open
	winAt              time.Time // when it was opened
	closing            bool      // quitting: a copy started now waits its turn
	quitOnce           sync.Once
	asking             atomic.Bool // the "stopped answering" box is open
	switching          bool        // the window is being reopened in another browser: don't quit
	actMu              sync.Mutex
	actAt              time.Time
	actVal             Activity
}

type Activity struct {
	Kind  string `json:"kind"`
	Title string `json:"title"`
}

func (d *Desk) cfgPath() string { return filepath.Join(d.dir, "desktop.json") }
func (d *Desk) save() {
	b, _ := json.MarshalIndent(d.cfg, "", "  ")
	writeAtomic(d.cfgPath(), b)
}

func (d *Desk) deviceKey() ([]byte, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.cfg.DeviceKey != "" {
		kind, val, _ := strings.Cut(d.cfg.DeviceKey, ":")
		raw, err := base64.StdEncoding.DecodeString(val)
		if err != nil {
			return nil, err
		}
		if kind == "dpapi" {
			return unprotectKey(raw)
		}
		return raw, nil
	}
	k := make([]byte, 32)
	rand.Read(k)
	if pk, err := protectKey(k); err == nil {
		d.cfg.DeviceKey = "dpapi:" + base64.StdEncoding.EncodeToString(pk)
	} else {
		d.cfg.DeviceKey = "plain:" + base64.StdEncoding.EncodeToString(k)
	}
	d.save()
	return k, nil
}

func (d *Desk) cookie() string { return fmt.Sprintf("sl_%d", d.cfg.UIPort) }

func (d *Desk) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	host := r.Host
	if h, _, err := net.SplitHostPort(r.Host); err == nil {
		host = h
	}
	if host != "127.0.0.1" && host != "localhost" {
		http.Error(w, "Sol Light only answers on this computer.", 403)
		return
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	p := r.URL.Path
	if p == "/auth" {
		if subtle.ConstantTimeCompare([]byte(r.URL.Query().Get("t")), []byte(d.token)) == 1 {
			http.SetCookie(w, &http.Cookie{Name: d.cookie(), Value: d.token, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
		}
		http.Redirect(w, r, "/", http.StatusFound)
		return
	}
	if p == "/api/ping" {
		jsonOut(w, 200, map[string]string{"app": "sollight3"})
		return
	}
	if p == "/api/open-window" { // Sol Light was started again
		if r.Method != "POST" || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Sol-Light")), []byte(d.token)) != 1 {
			fail(w, 401, "Open Sol Light from its icon to get in.")
			return
		}
		d.mu.Lock()
		closing := d.closing
		d.mu.Unlock()
		if closing {
			fail(w, 503, "closing")
			return
		}
		jsonOut(w, 200, map[string]bool{"ok": true})
		go d.showAgain()
		return
	}
	if !strings.HasPrefix(p, "/api/") {
		serveStatic(w, r)
		return
	}
	c, err := r.Cookie(d.cookie())
	if err != nil || subtle.ConstantTimeCompare([]byte(c.Value), []byte(d.token)) != 1 {
		fail(w, 401, "Open Sol Light from its icon to get in.")
		return
	}
	// only Sol Light's own pages: not another page on this computer (any port counts as the same
	// site for cookies), and not a page elsewhere that sends the browser here
	own := fmt.Sprintf(":%d", d.cfg.UIPort)
	if o := r.Header.Get("Origin"); o != "" && o != "http://127.0.0.1"+own && o != "http://localhost"+own {
		fail(w, 403, "Blocked.")
		return
	}
	if sf := r.Header.Get("Sec-Fetch-Site"); sf == "cross-site" || (sf == "same-site" && r.Header.Get("Origin") == "") {
		fail(w, 403, "Blocked.")
		return
	}
	d.mu.Lock()
	d.uiLast = time.Now()
	if d.updated != "" && !d.updMarked { // the new version's window is open: tell the update watcher it worked
		d.updMarked = true
		os.WriteFile(filepath.Join(d.dir, "update-ok"), []byte(d.updated), 0600)
	}
	d.mu.Unlock()
	switch {
	case strings.HasPrefix(p, "/api/update/"):
		d.serveUpdate(w, r, p)
	case p == "/api/local/info":
		d.mu.Lock()
		out := map[string]any{"desktop": true, "keepRunning": d.cfg.KeepRunning, "startup": d.cfg.Startup,
			"games": d.cfg.Games, "media": d.cfg.Media, "dataDir": d.dir, "protected": strings.HasPrefix(d.cfg.DeviceKey, "dpapi:") || dpapiAvailable(),
			"activitySupported": activitySupported(), "elevated": isElevated(), "os": runtime.GOOS,
			"updated": d.updated, "updateFailed": d.updFailed, "updateAsset": updateAsset(),
			"browse": d.win.canBrowse(), "windowBrowser": d.cfg.WindowBrowser, "windowBrowsers": windowBrowsers(), "windowDefault": usualWindowBrowser()}
		if _, err := os.Stat(filepath.Join(d.dir, "carry.json")); err == nil {
			out["carry"] = true
		}
		d.mu.Unlock()
		jsonOut(w, 200, out)
	case p == "/api/local/devicekey":
		k, err := d.deviceKey()
		if err != nil {
			fail(w, 500, "This computer's key couldn't be opened: "+err.Error())
			return
		}
		jsonOut(w, 200, map[string]string{"key": base64.StdEncoding.EncodeToString(k)})
	case p == "/api/local/settings" && r.Method == "POST":
		var b struct {
			KeepRunning, Startup, Games, Media *bool
		}
		json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&b)
		d.mu.Lock()
		if b.KeepRunning != nil {
			d.cfg.KeepRunning = *b.KeepRunning
		}
		if b.Startup != nil {
			if err := setStartup(*b.Startup, d.exe); err != nil {
				d.mu.Unlock()
				fail(w, 500, err.Error())
				return
			}
			d.cfg.Startup = *b.Startup
			// Starting with Windows means running in the background (for notifications);
			// turning it off goes back to quitting when the window closes.
			d.cfg.KeepRunning = *b.Startup
		}
		if b.Games != nil {
			d.cfg.Games = *b.Games
		}
		if b.Media != nil {
			d.cfg.Media = *b.Media
		}
		d.save()
		d.mu.Unlock()
		d.actMu.Lock()
		d.actAt = time.Time{}
		d.actMu.Unlock()
		jsonOut(w, 200, map[string]bool{"ok": true})
	case p == "/api/local/shrink":
		deskShrink.tmp = filepath.Join(d.dir, "smaller-work")
		deskShrink.serve(w, r, d.pcRoots(), "pc")
	case p == "/api/local/ffmpeg": // the app's own ffmpeg: GET how it's going, POST fetch it
		if r.Method == "POST" {
			if runtime.GOOS != "windows" {
				fail(w, 400, "On Linux, install it with: sudo apt install ffmpeg")
				return
			}
			go getFFmpeg(d.dir)
		}
		ffGet.Lock()
		out := map[string]any{"have": ffmpegOK() && !ffGet.busy, "busy": ffGet.busy, "error": ffGet.err, "done": ffGet.done, "total": ffGet.total, "os": runtime.GOOS}
		ffGet.Unlock()
		jsonOut(w, 200, out)
	case strings.HasPrefix(p, "/api/local/files/"):
		d.pcFiles(w, r, strings.TrimPrefix(p, "/api/local/files/"))
	case p == "/api/local/clipboard" && r.Method == "GET": // the app's own Paste, without the browser's permission
		t, err := clipRead()
		if err != nil {
			fail(w, 500, err.Error())
			return
		}
		jsonOut(w, 200, map[string]string{"text": t})
	case p == "/api/local/clipboard" && r.Method == "POST":
		var b struct {
			Text string `json:"text"`
		}
		if json.NewDecoder(io.LimitReader(r.Body, 16<<20)).Decode(&b) != nil {
			fail(w, 400, "Bad request.")
			return
		}
		if err := clipWrite(b.Text); err != nil {
			fail(w, 500, err.Error())
			return
		}
		jsonOut(w, 200, map[string]bool{"ok": true})
	case p == "/api/local/loud" && r.Method == "POST": // intercom: speakers on and up while it plays
		if r.URL.Query().Get("on") == "1" {
			loudStart()
		} else {
			loudStop()
		}
		jsonOut(w, 200, map[string]bool{"ok": true})
	case p == "/api/local/overlay-move" && r.Method == "POST":
		var b struct{ On, Reset bool }
		json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&b)
		overlayMove(b.On, b.Reset)
		jsonOut(w, 200, map[string]bool{"ok": true})
	case p == "/api/local/overlay" && r.Method == "POST":
		var b struct {
			Name, Text, Color, Room, RoomName, Avatar string
			Mine                                      bool
		}
		json.NewDecoder(io.LimitReader(r.Body, 512<<10)).Decode(&b)
		overlayShow(b.Name, b.Text, b.Color, b.Room, b.RoomName, b.Avatar, b.Mine)
		jsonOut(w, 200, map[string]bool{"ok": true})
	case p == "/api/local/music-overlay" && r.Method == "POST":
		var st musicState
		json.NewDecoder(io.LimitReader(r.Body, 512<<10)).Decode(&st)
		musicOverlay(st)
		jsonOut(w, 200, map[string]bool{"ok": true})
	case p == "/api/local/music-cmds": // waits up to 25 seconds for buttons pressed on the music overlay
		jsonOut(w, 200, map[string]any{"cmds": musicNextCmds(25 * time.Second)})
	case p == "/api/local/overlay-keep" && r.Method == "POST":
		var st overlayPinState
		json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&st)
		overlayKeep(st)
		jsonOut(w, 200, map[string]bool{"ok": true})
	case p == "/api/local/overlay-replies": // waits up to 25 seconds for an answer typed into the overlay
		jsonOut(w, 200, map[string]any{"replies": overlayNextReply(25 * time.Second)})
	case p == "/api/local/flash" && r.Method == "POST":
		go flashTaskbar()
		jsonOut(w, 200, map[string]bool{"ok": true})
	case p == "/api/local/open" && r.Method == "POST":
		var b struct{ URL, Browser string }
		json.NewDecoder(io.LimitReader(r.Body, 16384)).Decode(&b)
		u, err := url.Parse(b.URL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			fail(w, 400, "That isn't a web link.")
			return
		}
		if b.Browser == "window" { // a plain window of the browser Sol Light uses, with its own profile
			d.mu.Lock()
			prof, pref := d.webProfile(), d.cfg.WindowBrowser
			d.mu.Unlock()
			if err := openWebWindow(u.String(), prof, pref); err != nil {
				fail(w, 500, err.Error())
				return
			}
			jsonOut(w, 200, map[string]bool{"ok": true})
			return
		}
		if err := openURL(u.String(), b.Browser); err != nil {
			fail(w, 500, err.Error())
			return
		}
		jsonOut(w, 200, map[string]bool{"ok": true})
	case p == "/api/local/window-browser" && r.Method == "POST":
		// Sol Light's window in another browser. Each browser keeps its own copy of the window's
		// storage, so the page hands over what this device keeps (carry) and the new window takes
		// it in when it opens (GET /api/local/carry). The device's stored data is already locked
		// with this PC's key.
		var b struct {
			Browser string
			Carry   json.RawMessage
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 64<<20)).Decode(&b); err != nil {
			fail(w, 400, "Bad request")
			return
		}
		ok := b.Browser == ""
		for _, x := range windowBrowsers() {
			ok = ok || x.ID == b.Browser
		}
		if !ok {
			fail(w, 400, "That browser isn't on this computer.")
			return
		}
		if b.Browser == usualWindowBrowser() {
			b.Browser = ""
		}
		if len(b.Carry) > 0 {
			if err := os.WriteFile(filepath.Join(d.dir, "carry.json"), b.Carry, 0o600); err != nil {
				fail(w, 500, err.Error())
				return
			}
		}
		d.mu.Lock()
		d.cfg.WindowBrowser = b.Browser
		d.switching = true
		old := d.win
		d.mu.Unlock()
		d.save()
		jsonOut(w, 200, map[string]bool{"ok": true})
		go func() {
			time.Sleep(500 * time.Millisecond)
			if old != nil {
				old.Kill()
			}
			time.Sleep(time.Second)
			d.showWindow()
			d.mu.Lock()
			d.switching = false
			d.mu.Unlock()
		}()
	case p == "/api/local/carry": // taken once by the window that opens in the newly chosen browser
		f := filepath.Join(d.dir, "carry.json")
		b, err := os.ReadFile(f)
		if err != nil {
			jsonOut(w, 200, map[string]any{})
			return
		}
		os.Remove(f)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(b)
	case p == "/api/local/browsers":
		list, def := listBrowsers()
		jsonOut(w, 200, map[string]any{"browsers": list, "default": def})
	case p == "/api/local/fetch":
		fetchForPreview(w, r.URL.Query().Get("url"))
	case p == "/api/local/activity":
		jsonOut(w, 200, d.activity())
	case p == "/api/local/elevate" && r.Method == "POST": // Server files: open again with administrator rights, only when asked
		if runtime.GOOS != "windows" {
			fail(w, 400, "Only on Windows.")
			return
		}
		exe, err := os.Executable()
		if err != nil {
			fail(w, 500, err.Error())
			return
		}
		args := []string{"--takeover"}
		for _, a := range os.Args[1:] {
			if a != "--takeover" && a != "-takeover" && a != "--background" && a != "-background" {
				args = append(args, a)
			}
		}
		if err := runElevated(exe, args); err != nil {
			fail(w, 409, "Windows didn't allow it (the prompt was answered No, or this account isn't an administrator).")
			return
		}
		jsonOut(w, 200, map[string]bool{"ok": true})
		go func() { time.Sleep(400 * time.Millisecond); d.quit() }() // the new copy takes over the window's port
	case p == "/api/local/quit" && r.Method == "POST":
		jsonOut(w, 200, map[string]bool{"ok": true})
		go func() { time.Sleep(300 * time.Millisecond); d.quit() }()
	default:
		fail(w, 404, "Not found")
	}
}

func (d *Desk) activity() Activity {
	d.mu.Lock()
	games, media := d.cfg.Games, d.cfg.Media
	d.mu.Unlock()
	d.actMu.Lock()
	defer d.actMu.Unlock()
	if time.Since(d.actAt) < 10*time.Second {
		return d.actVal
	}
	d.actVal = detectActivity(games, media)
	d.actAt = time.Now()
	return d.actVal
}

// quit closes Sol Light completely, its window's browser too. It doesn't return.
func (d *Desk) quit() {
	d.quitOnce.Do(func() {
		d.mu.Lock()
		d.closing = true
		prof := d.windowProfile()
		d.mu.Unlock()
		d.endBrowser(prof, 3*time.Second)
		log.Printf("closed")
		os.Remove(filepath.Join(d.dir, "session3.token"))
		os.Exit(0)
	})
}

// reopen closes the window, however stuck it is, and opens a new one
func (d *Desk) reopen() {
	d.mu.Lock()
	prof := d.windowProfile()
	d.switching = true
	d.mu.Unlock()
	d.endBrowser(prof, 2*time.Second)
	time.Sleep(500 * time.Millisecond)
	d.showWindow()
	d.mu.Lock()
	d.switching = false
	d.mu.Unlock()
}

// frozen: Sol Light's page stopped answering (or answers again). It can't offer a way out itself.
func (d *Desk) frozen(stuck bool) {
	if !stuck {
		unaskFrozen()
		return
	}
	if !d.asking.CompareAndSwap(false, true) {
		return
	}
	what := askFrozen()
	d.asking.Store(false)
	switch what {
	case "open":
		log.Printf("window: opening it again, as asked")
		d.reopen()
	case "close":
		d.quit()
	}
}

func (d *Desk) windowURL() string {
	return fmt.Sprintf("http://127.0.0.1:%d/auth?t=%s", d.cfg.UIPort, d.token)
}

// iconVersion goes up whenever the program's icon changes.
const iconVersion = "7"

func (d *Desk) refreshIconsOnce() {
	mark := filepath.Join(d.dir, "icon-version")
	if b, _ := os.ReadFile(mark); strings.TrimSpace(string(b)) == iconVersion {
		return
	}
	refreshIcons()
	os.WriteFile(mark, []byte(iconVersion), 0o600)
}

// showAgain gives a window when Sol Light is started while it already runs. With a window open, its
// browser opens another one.
func (d *Desk) showAgain() {
	d.mu.Lock()
	prof, pref, win := d.windowProfile(), d.cfg.WindowBrowser, d.win
	d.mu.Unlock()
	if win.open() && win.cdp != nil && win.cdp.stuck.Load() {
		unaskFrozen()
		d.reopen()
		return
	}
	if win.open() {
		openWindow(d.windowURL(), prof, pref, false)
		return
	}
	d.showWindow()
}

func (d *Desk) showWindow() { d.showWindowTry(3) }

// showWindowTry opens the window. A copy that was just closed can leave its browser closing down for a
// moment; that one swallows the new window, so when no page arrives this tries again.
func (d *Desk) showWindowTry(tries int) {
	d.mu.Lock()
	prof, pref := d.windowProfile(), d.cfg.WindowBrowser
	d.mu.Unlock()
	d.clearLeftover(prof)
	allowClipboard(prof, d.cfg.UIPort)
	started := time.Now()
	d.mu.Lock()
	d.winAt = started
	d.mu.Unlock()
	cmd, err := openWindow(d.windowURL(), prof, pref, tries > 1) // the last time without the control pipe: no Browse, but a window
	watchWindowIDs(d.dir)
	if err != nil {
		log.Printf("couldn't open a window: %v", err)
	}
	if cmd == nil {
		return
	}
	d.mu.Lock()
	d.win = cmd
	d.mu.Unlock()
	if cmd.cdp != nil {
		cmd.cdp.onStuck.Store(d.frozen)
	}
	go func() {
		cmd.Wait()
		if time.Since(started) < 5*time.Second { // handed over to a browser that was already open
			time.Sleep(3 * time.Second)
			d.mu.Lock()
			again := tries > 1 && d.win == cmd && !d.switching && d.uiLast.Before(started)
			d.mu.Unlock()
			if again {
				log.Printf("the window didn't stay open; trying again")
				d.showWindowTry(tries - 1)
			}
			return
		}
		d.mu.Lock()
		keep := d.cfg.KeepRunning || d.switching || d.win != cmd
		d.mu.Unlock()
		if !keep {
			d.quit()
		}
	}()
}

func defaultDir() string {
	if d := os.Getenv("APPDATA"); d != "" {
		return filepath.Join(d, "Sol Light")
	}
	h, _ := os.UserHomeDir()
	return filepath.Join(h, ".sollight")
}

// defaultServerDir: /var/lib/sollight on Linux, ProgramData\Sol Light Server on Windows
func defaultServerDir() string {
	if d := os.Getenv("ProgramData"); d != "" {
		return filepath.Join(d, "Sol Light Server")
	}
	if os.Getenv("APPDATA") != "" {
		return filepath.Join(os.Getenv("APPDATA"), "Sol Light Server")
	}
	return "/var/lib/sollight"
}

func main() {
	hub := flag.Bool("server", false, "run as the always-on Sol Light server")
	flag.BoolVar(hub, "hub", false, "same as --server")
	ed := flag.String("edition", "locked", `"locked" (Sol Light Locked: end-to-end encrypted, home network and Tailscale only) or "open" (Sol Light: reachable from the internet, the server gives out room access)`)
	listen := flag.String("listen", "127.0.0.1:47901", "server: address to listen on (0.0.0.0:47901 for every network)")
	domain := flag.String("domain", "", "server (Sol Light edition): this server's web address, for automatic HTTPS on ports 80 and 443")
	dir := flag.String("data", "", "folder to keep everything in")
	maxMB := flag.Int64("max-mb", 100, "server: largest file that can be shared, in MB (the admin panel can change it)")
	bg := flag.Bool("background", false, "start without opening a window")
	uiPort := flag.Int("ui-port", 0, "port for the window (this computer only)")
	noWindow := flag.Bool("no-window", false, "never open a window (for testing)")
	updWatch := flag.String("update-watch", "", "(used by one-click updates) start this new version, and go back if it doesn't open")
	updPort := flag.Int("update-port", 0, "(used by one-click updates)")
	updMark := flag.String("update-mark", "", "(used by one-click updates)")
	updVer := flag.String("update-version", "", "(used by one-click updates)")
	updated := flag.String("updated", "", "(used by one-click updates) this copy was just updated to this version")
	updFailed := flag.String("update-failed", "", "(used by one-click updates) the update to this version didn't start")
	takeover := flag.Bool("takeover", false, "wait for the copy already running to close, then take its place (used by \"open as administrator\")")
	turnPort := flag.Int("turn-port", 3479, "server: port for the call relay (0 turns it off)")
	var videoLibs, musicLibs libFlag
	flag.Var(&videoLibs, "video", `server: share a folder of videos, as "Name=/path" (can be given more than once)`)
	flag.Var(&musicLibs, "music", `server: share a folder of music, as "Name=/path" (can be given more than once)`)
	var comicLibs, bookLibs libFlag
	flag.Var(&comicLibs, "comics", `server: share a folder of comics (cbz, cbr, pdf), as "Name=/path"`)
	flag.Var(&bookLibs, "books", `server: share a folder of ebooks (epub, pdf, txt), as "Name=/path"`)
	var upMusic libFlag
	flag.Var(&upMusic, "upload-music", `server: share a folder of music that allowed accounts may upload into, as "Name=/path"`)
	resetUser := flag.String("reset-password", "", "server: give this account a new password (stop the server first; with --data and --password), then stop")
	newPass := flag.String("password", "", "with --reset-password: the new password")
	version := flag.Bool("version", false, "print the version and stop")
	allowW := flag.Bool("allow-write", false, "Linux server, with sudo: let Sol Light change files in the folders named after it (Server files), then restart it")
	allowSvc := flag.String("service", "sollight", "with --allow-write: the systemd service's name")
	allowUser := flag.String("account", "sollight", "with --allow-write: the account the server runs as")
	flag.Parse()
	if *allowW {
		os.Exit(allowWrite(flag.Args(), *allowSvc, *allowUser))
	}

	if *version {
		fmt.Println("Sol Light", appVersion)
		return
	}
	if *updWatch != "" {
		runUpdateWatch(*updWatch, *updPort, *updMark, *updVer, flag.Args())
		return
	}
	if *ed == "open" || *ed == "sollight" {
		edition = "open"
	} else {
		edition = "locked"
	}
	dataFromFlag = *dir != ""
	if *dir == "" && (*hub || *resetUser != "") {
		*dir = defaultServerDir()
		if edition == "open" && os.Getenv("ProgramData") != "" {
			*dir += " (Open)" // Windows: the two editions keep separate accounts and rooms
		}
		if *hub {
			*dir = resolveDataDir(*dir) // the admin may have moved it (Admin › Server)
		} else if b, err := os.ReadFile(filepath.Join(*dir, pointerFile)); err == nil && strings.TrimSpace(string(b)) != "" {
			*dir = strings.TrimSpace(string(b))
		}
	} else if *hub {
		activeData, defaultData = *dir, *dir
	}
	if *resetUser != "" {
		if len(*newPass) < 8 {
			fmt.Fprintln(os.Stderr, "Give a new password of at least 8 characters with --password.")
			os.Exit(1)
		}
		resetPasswordCommand(*dir, *resetUser, *newPass)
		return
	}

	if *hub {
		os.MkdirAll(*dir, 0o700)
		log.SetFlags(log.LstdFlags)
		libs, err := parseLibs(videoLibs, musicLibs, comicLibs, bookLibs, upMusic)
		if err != nil {
			log.Fatal(err)
		}
		comicCacheDir = filepath.Join(*dir, "cache", "comics")
		if edition == "locked" && *domain != "" {
			log.Fatal("--domain is for the Sol Light edition (--edition open). Sol Light Locked stays on your home network and Tailscale.")
		}
		if placeholderDomain(*domain) {
			log.Printf("--domain %s is only the example from the start file, so https is off for now.", *domain)
			log.Printf("Put your own domain name there when you want people to reach this server from the internet.")
			*domain = ""
		}
		runHub(*listen, *dir, *maxMB, *turnPort, libs, *domain)
		return
	}

	d := &Desk{dir: *dir, updated: *updated, updFailed: *updFailed}
	if d.dir == "" {
		d.dir = defaultDir()
	}
	os.MkdirAll(d.dir, 0700)
	overlayFile = filepath.Join(d.dir, "overlay.json")
	if exe, err := os.Executable(); err == nil {
		d.exe = exe
	}
	logPath := filepath.Join(d.dir, "sollight.log")
	if st, err := os.Stat(logPath); err == nil && st.Size() > 1<<20 {
		os.Remove(logPath)
	}
	if lf, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600); err == nil {
		log.SetOutput(io.MultiWriter(lf, os.Stderr))
	}
	// 47841: Sol Light's own local port.
	d.cfg = DeskCfg{UIPort: 47841}
	extraToolDirs = append(extraToolDirs, filepath.Join(d.dir, "ffmpeg", "bin"))
	pcTrash.file = filepath.Join(d.dir, "pc-trash.json")
	go pcTrash.loop()
	if raw, err := os.ReadFile(d.cfgPath()); err == nil {
		json.Unmarshal(raw, &d.cfg)
	}
	if d.cfg.UIPort == 47831 || d.cfg.UIPort == 0 {
		d.cfg.UIPort = 47841 // early test builds saved another port
	}
	if *uiPort > 0 {
		d.cfg.UIPort = *uiPort
	}
	d.save()

	c := &http.Client{Timeout: 1500 * time.Millisecond}
	for i := 0; *takeover && i < 40; i++ { // the copy that started us is closing; wait until its port is free
		resp, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/api/ping", d.cfg.UIPort))
		if err != nil {
			break
		}
		resp.Body.Close()
		time.Sleep(250 * time.Millisecond)
	}
	if resp, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/api/ping", d.cfg.UIPort)); err == nil {
		resp.Body.Close()
		if tok, err := os.ReadFile(filepath.Join(d.dir, "session3.token")); err == nil && !*noWindow {
			token := strings.TrimSpace(string(tok))
			req, _ := http.NewRequest("POST", fmt.Sprintf("http://127.0.0.1:%d/api/open-window", d.cfg.UIPort), nil)
			req.Header.Set("X-Sol-Light", token)
			code := 0
			if r, err := c.Do(req); err == nil {
				r.Body.Close()
				code = r.StatusCode
			}
			if code == 200 {
				return
			}
			if code != 503 { // an older copy is running, which can't open one itself
				openWindow(fmt.Sprintf("http://127.0.0.1:%d/auth?t=%s", d.cfg.UIPort, token), d.windowProfile(), d.cfg.WindowBrowser, false)
				return
			}
			for i := 0; i < 40; i++ { // it's just closing: wait for that, then start as usual
				resp, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/api/ping", d.cfg.UIPort))
				if err != nil {
					break
				}
				resp.Body.Close()
				time.Sleep(250 * time.Millisecond)
			}
		} else {
			return
		}
	}
	d.token = randHex(24)
	os.WriteFile(filepath.Join(d.dir, "session3.token"), []byte(d.token), 0600)
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", d.cfg.UIPort))
	if err != nil {
		showError(fmt.Sprintf("Sol Light couldn't start: port %d is busy.\n\n%v", d.cfg.UIPort, err))
		os.Exit(1)
	}
	log.Printf("started; window on 127.0.0.1:%d", d.cfg.UIPort)
	go func() {
		for range time.Tick(time.Minute) {
			d.mu.Lock()
			idle := !d.uiLast.IsZero() && time.Since(d.uiLast) > 10*time.Minute
			keep := d.cfg.KeepRunning
			d.mu.Unlock()
			if idle && !keep && !deskShrink.working() { // not in the middle of converting a video
				d.quit()
			}
		}
	}()
	if !*bg && !*noWindow {
		go func() { time.Sleep(200 * time.Millisecond); d.showWindow() }()
	}
	go d.refreshIconsOnce()
	go d.watchClosed()
	fmt.Println("Sol Light window:", d.windowURL())
	(&http.Server{Handler: d, ReadHeaderTimeout: 10 * time.Second}).Serve(ln)
}

// fetchForPreview gets the start of a web page (or a small picture) so the app can
// build a link preview. Only the person who sent the link fetches it; the preview
// then travels to the others locked inside the message.
var previewClient = &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
	if len(via) >= 6 {
		return errors.New("too many redirects")
	}
	return nil
}}

func fetchForPreview(w http.ResponseWriter, raw string) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		fail(w, 400, "That isn't a web link.")
		return
	}
	req, _ := http.NewRequest("GET", u.String(), nil)
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; Sol Light/3; link preview) facebookexternalhit/1.1")
	req.Header.Set("Accept", "text/html,application/xhtml+xml,image/*;q=0.9,*/*;q=0.5")
	req.Header.Set("Accept-Language", "en-US,en;q=0.8")
	resp, err := previewClient.Do(req)
	if err != nil {
		fail(w, 502, "Couldn't reach that page.")
		return
	}
	defer resp.Body.Close()
	ct := resp.Header.Get("Content-Type")
	limit := int64(1 << 20)
	if strings.HasPrefix(ct, "image/") {
		limit = 4 << 20
	} else if !strings.Contains(ct, "html") && !strings.Contains(ct, "json") && ct != "" {
		limit = 0
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("X-Type", ct)
	w.Header().Set("X-Final-URL", resp.Request.URL.String())
	w.WriteHeader(resp.StatusCode)
	if limit > 0 {
		io.Copy(w, io.LimitReader(resp.Body, limit))
	}
}
