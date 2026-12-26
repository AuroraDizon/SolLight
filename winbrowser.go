package main

import (
	"log"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
)

// windowOrder: the chosen browser first, then the rest in the usual order
func windowOrder(pref string) []string {
	out := []string{}
	if pref != "" {
		out = append(out, pref)
	}
	for _, k := range windowKinds {
		if k.ID != pref {
			out = append(out, k.ID)
		}
	}
	return out
}

// windowProfile: each browser keeps Sol Light's window in its own folder (two different browsers
// must never share one), the default browser in "window" as before
func (d *Desk) windowProfile() string {
	if b := d.cfg.WindowBrowser; b != "" && b != defaultWindowBrowser {
		return filepath.Join(d.dir, "window-"+b)
	}
	return filepath.Join(d.dir, "window")
}

// webProfile: web pages opened in a Sol Light window, kept apart from Sol Light's own
func (d *Desk) webProfile() string {
	b := d.cfg.WindowBrowser
	if b == "" {
		b = usualWindowBrowser()
	}
	return filepath.Join(d.dir, "web-"+b)
}

// usualWindowBrowser: the one used when none is chosen (Edge on Windows, else the first found)
func usualWindowBrowser() string {
	for _, id := range windowOrder("") {
		if windowBrowserPath(id) != "" {
			return id
		}
	}
	return ""
}

// winProc: the browser showing Sol Light's window, and its control pipe when it has one
type winProc struct {
	p    *os.Process
	done chan struct{}
	cdp  *cdpConn
}

func (w *winProc) Wait() { <-w.done }
func (w *winProc) Kill() { w.p.Kill() }

func (w *winProc) open() bool {
	if w == nil {
		return false
	}
	select {
	case <-w.done:
		return false
	default:
		return true
	}
}

// canBrowse: Sol Light's window can show web pages inside it (Browse)
func (w *winProc) canBrowse() bool { return w != nil && w.cdp != nil && w.cdp.ok.Load() }

func originOf(u string) string {
	if p, err := url.Parse(u); err == nil {
		return p.Scheme + "://" + p.Host
	}
	return ""
}

// startWindow starts the browser with a private control pipe if asked, or plainly if that fails. The
// browser closes when the pipe does, so only a program that stays may ask for one.
func startWindow(path string, args []string, page string, control bool) (*winProc, error) {
	// Windows sets this for programs opened from Explorer. Edge then starts itself over without it, and
	// the pipe is lost on the way.
	os.Unsetenv("__COMPAT_LAYER")
	if control {
		w, err := startControlled(path, append(args[:len(args):len(args)], "--remote-debugging-pipe"), originOf(page))
		if err == nil {
			return w, nil
		}
		log.Printf("window without browsing inside: %v", err)
	}
	cmd := exec.Command(path, args...)
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	w := &winProc{p: cmd.Process, done: make(chan struct{})}
	go func() { cmd.Wait(); close(w.done) }()
	return w, nil
}
