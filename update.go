package main

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// One-click updates for the desktop app (Windows and Linux).
//
// Each GitHub release carries SolLight-update.json (the version and the SHA-256 of every program)
// and SolLight-update.json.sig, an Ed25519 signature made with the project's private update key
// (tools/signrelease). The app holds only the public half below, so it installs nothing that key
// didn't sign. A fork with its own key puts its own public key here; with no key, or a release
// without the two files, the app only offers the release page.
//
// Installing: the new program is downloaded beside the running one and checked. Then the running
// one is renamed to "<name>.old" (Windows allows renaming a running program), the new one takes
// its name, and a small watcher (the old program, started again from its new name) starts the
// new version. If the new version hasn't opened its window within 90 seconds, or stops, the
// watcher puts the old one back and starts it. The old copy stays as a backup until the next update.
const updatePublicKey = "hWp23DV+7+ZV9JTzrYs77RkUv1IaHD343AX12Teqpp8="

type updManifest struct {
	App     string            `json:"app"`
	Version string            `json:"version"`
	Files   map[string]string `json:"files"`
}

// checkManifest: is this list signed by our update key, and newer than what's running?
func checkManifest(man, sig string) (*updManifest, error) {
	pub, err := base64.StdEncoding.DecodeString(updatePublicKey)
	if err != nil || len(pub) != ed25519.PublicKeySize {
		return nil, errors.New("this copy of Sol Light has no update key")
	}
	s, err := base64.StdEncoding.DecodeString(strings.TrimSpace(sig))
	if err != nil || !ed25519.Verify(ed25519.PublicKey(pub), []byte(man), s) {
		return nil, errors.New("the update's signature doesn't match, so it wasn't installed")
	}
	var m updManifest
	if json.Unmarshal([]byte(man), &m) != nil || m.App != "sollight" || m.Version == "" {
		return nil, errors.New("the update's list of files couldn't be read")
	}
	if !newerVersion(m.Version, appVersion) {
		return nil, fmt.Errorf("Sol Light %s is already the newest", appVersion)
	}
	return &m, nil
}

// updateAsset: which release file is this computer's program
func updateAsset() string {
	switch {
	case runtime.GOOS == "windows":
		return "SolLight.exe"
	case runtime.GOOS == "linux" && runtime.GOARCH == "arm64":
		return "sollight-arm64"
	case runtime.GOOS == "linux" && runtime.GOARCH == "amd64":
		return "sollight"
	}
	return ""
}

type updState struct {
	sync.Mutex
	Stage   string `json:"stage"` // "", "download", "ready", "error"
	Version string `json:"version"`
	Done    int64  `json:"done"`
	Total   int64  `json:"total"`
	Err     string `json:"error,omitempty"`
	newPath string
}

var updJob updState

func (d *Desk) serveUpdate(w http.ResponseWriter, r *http.Request, p string) {
	switch {
	case p == "/api/update/status":
		updJob.Lock()
		defer updJob.Unlock()
		jsonOut(w, 200, &updJob)
	case p == "/api/update/start" && r.Method == "POST":
		var b struct {
			Manifest, Sig string
			Assets        map[string]struct{ URL string }
		}
		json.NewDecoder(io.LimitReader(r.Body, 256<<10)).Decode(&b)
		m, err := checkManifest(b.Manifest, b.Sig)
		if err != nil {
			fail(w, 409, err.Error())
			return
		}
		name := updateAsset()
		want, a := m.Files[name], b.Assets[name]
		if name == "" || want == "" || !releaseURL(a.URL) {
			fail(w, 409, "This release has no one-click update for this computer. Get it from the release page instead.")
			return
		}
		exe, err := d.exePath()
		if err != nil {
			fail(w, 500, err.Error())
			return
		}
		f, err := os.OpenFile(exe+".new", os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
		if err != nil {
			fail(w, 409, "Sol Light isn't allowed to change the folder it's in ("+filepath.Dir(exe)+"). Get the update from the release page instead, or move SolLight to a folder of your own.")
			return
		}
		updJob.Lock()
		if updJob.Stage == "download" {
			updJob.Unlock()
			f.Close()
			fail(w, 409, "The update is already downloading.")
			return
		}
		updJob.Stage, updJob.Version, updJob.Done, updJob.Total, updJob.Err, updJob.newPath = "download", m.Version, 0, 0, "", exe+".new"
		updJob.Unlock()
		go downloadUpdate(f, a.URL, want)
		jsonOut(w, 200, map[string]bool{"ok": true})
	case p == "/api/update/apply" && r.Method == "POST":
		updJob.Lock()
		ready, ver, newPath := updJob.Stage == "ready", updJob.Version, updJob.newPath
		updJob.Unlock()
		if !ready {
			fail(w, 409, "The update isn't downloaded yet.")
			return
		}
		if err := d.applyUpdate(newPath, ver); err != nil {
			fail(w, 500, "The update couldn't be put in place: "+err.Error())
			return
		}
		jsonOut(w, 200, map[string]bool{"ok": true})
		go func() { time.Sleep(400 * time.Millisecond); d.quit() }() // the watcher starts the new version once our port is free
	default:
		fail(w, 404, "Not found")
	}
}

func (d *Desk) exePath() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	if e, err := filepath.EvalSymlinks(exe); err == nil {
		exe = e
	}
	return exe, nil
}

func downloadUpdate(f *os.File, url, want string) {
	fin := func(err error) {
		updJob.Lock()
		if err != nil {
			updJob.Stage, updJob.Err = "error", err.Error()
			os.Remove(updJob.newPath)
		} else {
			updJob.Stage = "ready"
		}
		updJob.Unlock()
	}
	defer f.Close()
	req, _ := http.NewRequest("GET", url, nil)
	req.Header.Set("User-Agent", "sollight/"+appVersion)
	resp, err := (&http.Client{Timeout: 30 * time.Minute}).Do(req)
	if err != nil {
		fin(errors.New("GitHub couldn't be reached"))
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		fin(fmt.Errorf("GitHub answered %d", resp.StatusCode))
		return
	}
	updJob.Lock()
	updJob.Total = resp.ContentLength
	updJob.Unlock()
	h := sha256.New()
	buf := make([]byte, 256<<10)
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			if _, err := f.Write(buf[:n]); err != nil {
				fin(err)
				return
			}
			h.Write(buf[:n])
			updJob.Lock()
			updJob.Done += int64(n)
			updJob.Unlock()
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			fin(errors.New("the download stopped part way; try again"))
			return
		}
	}
	if err := f.Close(); err != nil {
		fin(err)
		return
	}
	if hex.EncodeToString(h.Sum(nil)) != want {
		fin(errors.New("the downloaded file isn't the one the release signed, so it wasn't installed"))
		return
	}
	fin(nil)
}

// applyUpdate swaps the programs and starts the watcher (the old program, from its new name).
func (d *Desk) applyUpdate(newPath, ver string) error {
	exe, err := d.exePath()
	if err != nil {
		return err
	}
	old := exe + ".old"
	os.Remove(old)
	if err := os.Rename(exe, old); err != nil {
		return err
	}
	if err := os.Rename(newPath, exe); err != nil {
		os.Rename(old, exe)
		return err
	}
	mark := filepath.Join(d.dir, "update-ok")
	os.Remove(mark)
	args := []string{"--update-watch", exe, "--update-port", fmt.Sprint(d.cfg.UIPort), "--update-mark", mark, "--update-version", ver, "--"}
	args = append(args, d.restartArgs()...)
	c := exec.Command(old, args...)
	detach(c)
	if err := c.Start(); err != nil {
		os.Rename(exe, newPath)
		os.Rename(old, exe)
		return err
	}
	c.Process.Release()
	log.Printf("update: %s → %s, watcher started", appVersion, ver)
	return nil
}

// restartArgs: how this copy was started, without the one-time flags
func (d *Desk) restartArgs() []string {
	var out []string
	skip := false
	for _, a := range os.Args[1:] {
		if skip {
			skip = false
			continue
		}
		n := strings.TrimLeft(strings.SplitN(a, "=", 2)[0], "-")
		switch n {
		case "takeover", "background":
			continue
		case "updated", "update-failed":
			if !strings.Contains(a, "=") {
				skip = true
			}
			continue
		}
		out = append(out, a)
	}
	return out
}

// runUpdateWatch: started by applyUpdate. Waits for the old copy to close, starts the new one,
// and goes back to the old one if the new one doesn't open its window.
func runUpdateWatch(exe string, port int, mark, ver string, args []string) {
	c := &http.Client{Timeout: 1500 * time.Millisecond}
	for i := 0; i < 80; i++ {
		resp, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/api/ping", port))
		if err != nil {
			break
		}
		resp.Body.Close()
		time.Sleep(250 * time.Millisecond)
	}
	start := func(path string, extra ...string) (*exec.Cmd, error) {
		cmd := exec.Command(path, append(append([]string{}, args...), extra...)...)
		detach(cmd)
		return cmd, cmd.Start()
	}
	old, _ := os.Executable()
	cmd, err := start(exe, "--updated="+ver)
	ok := false
	if err == nil {
		exited := make(chan struct{})
		go func() { cmd.Wait(); close(exited) }()
		deadline := time.After(90 * time.Second)
	wait:
		for {
			select {
			case <-exited:
				break wait
			case <-deadline:
				break wait
			case <-time.After(500 * time.Millisecond):
				if b, err := os.ReadFile(mark); err == nil && strings.TrimSpace(string(b)) == ver {
					ok = true
					break wait
				}
			}
		}
		if !ok {
			cmd.Process.Kill()
			time.Sleep(time.Second)
		}
	}
	if ok {
		return
	}
	// back to the old version
	os.Remove(exe + ".failed")
	os.Rename(exe, exe+".failed")
	if os.Rename(old, exe) == nil {
		old = exe
	}
	start(old, "--update-failed="+ver)
}
