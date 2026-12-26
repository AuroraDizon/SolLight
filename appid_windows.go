package main

// Gives Sol Light's window its own place on the taskbar. The window is an Edge (or Chrome) app
// window, and Windows groups those by an ID that Edge makes up from the address (127.0.0.1) and
// the profile's folder name, so another app made the same way shared the
// button and its icon. Here each Sol Light window gets Sol Light's own ID, name and icon.

import (
	_ "embed"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	procSHGetPropertyStoreForWindow = syscall.NewLazyDLL("shell32.dll").NewProc("SHGetPropertyStoreForWindow")
	procCoInitializeEx              = syscall.NewLazyDLL("ole32.dll").NewProc("CoInitializeEx")
	appIDOnce                       sync.Once
)

type winGUID struct {
	D1     uint32
	D2, D3 uint16
	D4     [8]byte
}
type propKey struct {
	fmtid winGUID
	pid   uint32
}

// PROPVARIANT holding a string (VT_LPWSTR)
type propVariant struct {
	vt         uint16
	r1, r2, r3 uint16
	val        uintptr
	pad        uintptr
}

var (
	iidPropertyStore = winGUID{0x886d8eeb, 0x8cf2, 0x4446, [8]byte{0x8d, 0x02, 0xcd, 0xba, 0x1d, 0xbd, 0xcf, 0x99}}
	fmtAppUserModel  = winGUID{0x9F4C2855, 0x9F79, 0x4B39, [8]byte{0xA8, 0xD0, 0xE1, 0xD4, 0x2D, 0xE1, 0xD5, 0xF3}}
)

const solLightAppID = "SolLight.Desktop"

//go:embed sollight.ico
var iconFile []byte

// taskbarIcon: Sol Light's icon as a file of its own, named for this icon's version, for the
// taskbar button. Windows remembers icons by path, and SolLight.exe itself is swapped during
// one-click updates: if Windows looks at that moment it keeps a blank page for the path. A file
// that never changes under its name can't be remembered wrong.
func taskbarIcon(dir, exe string) string {
	f := filepath.Join(dir, "icons", "sollight-"+iconVersion+".ico")
	if b, err := os.ReadFile(f); err == nil && len(b) == len(iconFile) {
		return f + ",0"
	}
	os.MkdirAll(filepath.Dir(f), 0o755)
	if os.WriteFile(f+".tmp", iconFile, 0o644) == nil && os.Rename(f+".tmp", f) == nil {
		return f + ",0"
	}
	return exe + ",0"
}

// tagWindow sets the taskbar ID, the name and the icon for one window.
func tagWindow(hwnd uintptr, exe, icon string) bool {
	var obj *struct{ vtbl *[8]uintptr }
	if r, _, _ := procSHGetPropertyStoreForWindow.Call(hwnd, uintptr(unsafe.Pointer(&iidPropertyStore)), uintptr(unsafe.Pointer(&obj))); r != 0 || obj == nil {
		return false
	}
	vtbl, store := obj.vtbl, uintptr(unsafe.Pointer(obj))
	defer syscall.SyscallN(vtbl[2], store) // Release
	set := func(pid uint32, s string) {
		p, _ := syscall.UTF16PtrFromString(s)
		key := propKey{fmtAppUserModel, pid}
		v := propVariant{vt: 31, val: uintptr(unsafe.Pointer(p))}                                    // VT_LPWSTR
		syscall.SyscallN(vtbl[6], store, uintptr(unsafe.Pointer(&key)), uintptr(unsafe.Pointer(&v))) // SetValue
		runtime.KeepAlive(p)
	}
	// the name, command and icon first: Windows reads them when the ID changes
	set(2, `"`+exe+`"`)   // RelaunchCommand (pinning it starts Sol Light)
	set(4, "Sol Light")   // RelaunchDisplayNameResource
	set(3, icon)          // RelaunchIconResource
	set(5, solLightAppID) // ID
	return true
}

// watchWindowIDs keeps giving new Sol Light windows their own taskbar button, for as long as
// the app runs.
func watchWindowIDs(dir string) {
	appIDOnce.Do(func() {
		exe, err := os.Executable()
		if err != nil {
			return
		}
		icon := taskbarIcon(dir, exe)
		go func() {
			runtime.LockOSThread()
			procCoInitializeEx.Call(0, 2) // COINIT_APARTMENTTHREADED
			if !dataFromFlag {            // not for a copy that's being tried out
				fixPins(pinPlaces(), exe, strings.TrimSuffix(icon, ",0"))
			}
			done := map[uintptr]bool{}
			for i := 0; ; i++ {
				eachWindow(func(hwnd uintptr) {
					if done[hwnd] {
						giveIcon(hwnd, i%10 == 0) // and now and then without asking, in case reading it fails
						return
					}
					cls := make([]uint16, 64)
					procGetClassNameW.Call(hwnd, uintptr(unsafe.Pointer(&cls[0])), 64)
					if syscall.UTF16ToString(cls) != "Chrome_WidgetWin_1" || !isSolLightTitle(windowText(hwnd)) {
						return
					}
					if tagWindow(hwnd, exe, icon) {
						done[hwnd] = true
						giveIcon(hwnd, true)
					}
				})
				// forget closed windows. A window still open is never tagged twice: setting its
				// taskbar ID again makes Windows rebuild the button, which can come back blank.
				for h := range done {
					if ok, _, _ := procIsWindow.Call(h); ok == 0 {
						delete(done, h)
					}
				}
				if i < 60 {
					time.Sleep(500 * time.Millisecond) // quickly while the window is opening
				} else {
					time.Sleep(3 * time.Second)
				}
			}
		}()
	})
}

// Sol Light's window titles: "Sol Light", or "<room> · Sol Light" and the like.
func isSolLightTitle(t string) bool {
	return t == "Sol Light" || strings.HasSuffix(t, "Sol Light") || strings.HasPrefix(t, "Sol Light")
}

var (
	procSendMessageTimeoutW = user32.NewProc("SendMessageTimeoutW")
	procPostMessageW        = user32.NewProc("PostMessageW")
	procLoadImageW          = user32.NewProc("LoadImageW")
	procGetDpiForWindow     = user32.NewProc("GetDpiForWindow")
	procGetModuleHandleW    = syscall.NewLazyDLL("kernel32.dll").NewProc("GetModuleHandleW")
	winIcons                = map[int]uintptr{} // by size; only the watchWindowIDs thread uses it
)

// giveIcon puts Sol Light's own icon (from SolLight.exe) on a window and its taskbar button.
// The browser would show the page's icon, which it may not have loaded yet, or an old one it
// remembers, and may put that back later, so this looks again each round.
func giveIcon(h uintptr, first bool) {
	const getIcon, setIcon, abortIfHung = 0x7F, 0x80, 2
	dpi := uintptr(96)
	if procGetDpiForWindow.Find() == nil {
		if d, _, _ := procGetDpiForWindow.Call(h); d != 0 {
			dpi = d
		}
	}
	self, _, _ := procGetModuleHandleW.Call(0)
	for which, size := range []int{16, 32} { // the small one, then the big one
		size = size * int(dpi) / 96
		icon := winIcons[size]
		if icon == 0 {
			icon, _, _ = procLoadImageW.Call(self, 1, 1, uintptr(size), uintptr(size), 0) // icon group 1, IMAGE_ICON
			if icon == 0 {
				return
			}
			winIcons[size] = icon
		}
		var now uintptr
		ok, _, _ := procSendMessageTimeoutW.Call(h, getIcon, uintptr(which), 0, abortIfHung, 200, uintptr(unsafe.Pointer(&now)))
		if first || ok != 0 && now != icon {
			procPostMessageW.Call(h, setIcon, uintptr(which), icon)
		}
	}
}
