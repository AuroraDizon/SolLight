//go:build !windows

package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"
)

func dpapiAvailable() bool                  { return false }
func protectKey(key []byte) ([]byte, error) { return nil, errors.New("not on Windows") }
func unprotectKey(b []byte) ([]byte, error) { return nil, errors.New("not on Windows") }
func showError(msg string) {
	fmt.Fprintln(os.Stderr, msg)
	if runtime.GOOS == "linux" {
		if p, err := exec.LookPath("zenity"); err == nil {
			exec.Command(p, "--error", "--title=Sol Light", "--text="+msg).Start()
		} else if p, err := exec.LookPath("notify-send"); err == nil {
			exec.Command(p, "Sol Light", msg).Start()
		}
	}
}

// setStartup: on Linux, an autostart entry in ~/.config/autostart
func setStartup(on bool, exe string) error {
	if runtime.GOOS != "linux" {
		return nil
	}
	dir := os.Getenv("XDG_CONFIG_HOME")
	if dir == "" {
		h, _ := os.UserHomeDir()
		dir = filepath.Join(h, ".config")
	}
	f := filepath.Join(dir, "autostart", "sollight.desktop")
	if !on {
		os.Remove(f)
		return nil
	}
	os.MkdirAll(filepath.Dir(f), 0o755)
	return os.WriteFile(f, []byte("[Desktop Entry]\nType=Application\nName=Sol Light\nExec=\""+exe+"\" --background\nIcon=sol-light\nX-GNOME-Autostart-enabled=true\n"), 0o644)
}

// openWindow opens Sol Light in its own app-style window with Chromium, Chrome, Brave or Edge
// (whichever is installed), with a private profile. Without any of them it opens the default browser.
func openWindow(url, profile string) (*exec.Cmd, error) {
	names := []string{"chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "brave-browser", "brave", "microsoft-edge", "microsoft-edge-stable", "vivaldi"}
	if runtime.GOOS == "darwin" {
		for _, app := range []string{"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"} {
			if _, err := os.Stat(app); err == nil {
				names = append([]string{app}, names...)
			}
		}
	}
	for _, n := range names {
		p, err := exec.LookPath(n)
		if err != nil {
			continue
		}
		cmd := exec.Command(p, "--app="+url, "--user-data-dir="+profile, "--no-first-run", "--no-default-browser-check",
			"--autoplay-policy=no-user-gesture-required", "--class=sollight", "--window-size=1320,880",
			"--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-sync")
		if err := cmd.Start(); err == nil {
			return cmd, nil
		}
	}
	fmt.Println("Open this in a browser:", url)
	return nil, openURL(url, "")
}

func flashTaskbar() {}

var openedURLs []string // for testing

func openURL(u, browser string) error {
	openedURLs = append(openedURLs, u)
	opener := "xdg-open"
	if runtime.GOOS == "darwin" {
		opener = "open"
	}
	if p, err := exec.LookPath(opener); err == nil {
		return exec.Command(p, u).Start()
	}
	fmt.Println("open:", u)
	return nil
}

type browserInfo struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func listBrowsers() ([]browserInfo, string) {
	return []browserInfo{{"default", "Default browser"}}, "Default browser"
}

func refreshIcons() {}

func overlayShow(name, text, color, room, roomName, avatar string, mine bool) {}

type overlayReply struct {
	Room string `json:"room"`
	Text string `json:"text"`
}

func overlayNextReply(wait time.Duration) []overlayReply { time.Sleep(wait); return nil }
func overlayMove(on, reset bool)                         {}

var overlayFile string

type musicState struct {
	Show    bool    `json:"show"`
	Title   string  `json:"title"`
	Album   string  `json:"album"`
	Art     string  `json:"art"`
	Playing bool    `json:"playing"`
	Pos     float64 `json:"pos"`
	Dur     float64 `json:"dur"`
	Loop    string  `json:"loop"`
}

func musicOverlay(st musicState) {}

func musicNextCmds(wait time.Duration) []string { time.Sleep(wait); return nil }

type overlayRoom struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}
type overlayMsg struct {
	Name string `json:"name"`
	Text string `json:"text"`
	Mine bool   `json:"mine"`
}
type overlayPinState struct {
	Show    bool                    `json:"show"`
	Rooms   []overlayRoom           `json:"rooms"`
	Room    string                  `json:"room"`
	Recent  map[string][]overlayMsg `json:"recent"`
	Avatars map[string]string       `json:"avatars"`
}

func overlayKeep(st overlayPinState) {}

// intercom: the PC turns its speakers on and up only on Windows
func loudStart() {}
func loudStop()  {}
