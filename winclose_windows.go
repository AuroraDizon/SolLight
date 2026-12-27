package main

// Closing completely. Sol Light used to end only when the browser program it had started ended. That
// missed two cases, and left Sol Light in Task Manager: a browser that stays after its last window is
// closed, and a window that opened in a browser left over from before. So this looks at the windows
// themselves, and ends a browser that won't go by itself.

import (
	"log"
	"os"
	"syscall"
	"time"
	"unsafe"
)

var (
	procFindWindowExW   = user32.NewProc("FindWindowExW")
	procFindWindowW     = user32.NewProc("FindWindowW")
	procSetDlgItemTextW = user32.NewProc("SetDlgItemTextW")
)

const frozenTitle = "Sol Light has stopped answering"

// profileBrowser: the process of the browser that uses this profile folder, 0 when there's none.
// Chromium browsers keep a hidden window named after the folder, to find each other by.
func profileBrowser(profile string) int {
	cls, _ := syscall.UTF16PtrFromString("Chrome_MessageWindow")
	name, err := syscall.UTF16PtrFromString(profile)
	if err != nil {
		return 0
	}
	const messageOnly = ^uintptr(2) // HWND_MESSAGE
	h, _, _ := procFindWindowExW.Call(messageOnly, 0, uintptr(unsafe.Pointer(cls)), uintptr(unsafe.Pointer(name)))
	if h == 0 {
		return 0
	}
	return windowPID(h)
}

func windowPID(h uintptr) int {
	var pid uint32
	procGetWindowThreadProcessID.Call(h, uintptr(unsafe.Pointer(&pid)))
	return int(pid)
}

// hasWindow: is any window of this program open? (Minimized ones count.)
func hasWindow(pid int) bool {
	found := false
	eachWindow(func(h uintptr) { found = found || windowPID(h) == pid })
	return found
}

// endBrowser closes the browser that uses this profile folder: asked first, so it can save its
// things, and stopped if it's still there after the wait.
func (d *Desk) endBrowser(profile string, wait time.Duration) {
	pid := profileBrowser(profile)
	if pid == 0 {
		return
	}
	d.mu.Lock()
	win := d.win
	d.mu.Unlock()
	if win.canBrowse() {
		// not waited for: writing to a browser that hangs can take forever
		go win.cdp.call("", "Browser.close", map[string]any{}, nil)
	} else {
		eachWindow(func(h uintptr) {
			if windowPID(h) == pid {
				procPostMessageW.Call(h, 0x10, 0, 0) // WM_CLOSE
			}
		})
	}
	for end := time.Now().Add(wait); time.Now().Before(end); time.Sleep(100 * time.Millisecond) {
		if profileBrowser(profile) != pid {
			return
		}
	}
	if p, err := os.FindProcess(pid); err == nil {
		log.Printf("window: its browser didn't close by itself; stopped it")
		p.Kill()
		p.Release()
	}
	for i := 0; i < 20 && profileBrowser(profile) == pid; i++ {
		time.Sleep(100 * time.Millisecond)
	}
}

// clearLeftover ends a browser that stayed without a window: a new window would open in it, out of Sol
// Light's control.
func (d *Desk) clearLeftover(profile string) {
	if pid := profileBrowser(profile); pid != 0 && !hasWindow(pid) {
		d.endBrowser(profile, time.Second)
	}
}

// watchClosed closes Sol Light (unless it's set to stay in the background) once its last window is gone.
func (d *Desk) watchClosed() {
	seen, gone := false, 0
	for range time.Tick(time.Second) {
		d.mu.Lock()
		prof, switching := d.windowProfile(), d.switching
		arrived := d.uiLast.After(d.winAt) // else the window is still being opened, see showWindowTry
		d.mu.Unlock()
		if switching {
			seen, gone = false, 0
			continue
		}
		if pid := profileBrowser(prof); pid != 0 && hasWindow(pid) {
			seen, gone = arrived, 0
			continue
		}
		if !seen {
			continue
		}
		if gone++; gone < 3 {
			continue
		}
		seen, gone = false, 0
		d.mu.Lock()
		keep := d.cfg.KeepRunning
		d.mu.Unlock()
		if !keep {
			d.quit()
		}
		d.endBrowser(prof, 3*time.Second)
	}
}

// askFrozen: Sol Light's page is gray or doesn't answer, so it can't show a button itself. Windows' own
// message box does. Returns "open", "close" or "wait".
func askFrozen() string {
	t, _ := syscall.UTF16PtrFromString(frozenTitle)
	m, _ := syscall.UTF16PtrFromString("Sol Light's window has stopped answering. It may be gray or frozen.\n\n" +
		"Open again: closes the window and opens a new one.\n" +
		"Close fully: closes Sol Light completely.\n" +
		"Wait: leaves it as it is.")
	done := make(chan struct{})
	go func() { // Yes, No and Cancel get names that say what they do
		for {
			if h := frozenBox(); h != 0 {
				for id, s := range map[uintptr]string{6: "Open again", 7: "Close fully", 2: "Wait"} {
					p, _ := syscall.UTF16PtrFromString(s)
					procSetDlgItemTextW.Call(h, id, uintptr(unsafe.Pointer(p)))
				}
				return
			}
			select {
			case <-done:
				return
			case <-time.After(20 * time.Millisecond):
			}
		}
	}()
	const flags = 0x3 | 0x30 | 0x10000 | 0x40000 // Yes No Cancel, warning, to the front, on top
	r, _, _ := procMsgBox.Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), flags)
	close(done)
	switch r {
	case 6:
		return "open"
	case 7:
		return "close"
	}
	return "wait"
}

// frozenBox: the message box above, while it's open (this copy's own)
func frozenBox() uintptr {
	cls, _ := syscall.UTF16PtrFromString("#32770")
	t, _ := syscall.UTF16PtrFromString(frozenTitle)
	h, _, _ := procFindWindowW.Call(uintptr(unsafe.Pointer(cls)), uintptr(unsafe.Pointer(t)))
	if h != 0 && windowPID(h) != os.Getpid() {
		return 0
	}
	return h
}

// unaskFrozen takes the message box away: the page answers again
func unaskFrozen() {
	if h := frozenBox(); h != 0 {
		procPostMessageW.Call(h, 0x10, 0, 0) // WM_CLOSE counts as Wait
	}
}
