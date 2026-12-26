//go:build windows

package main

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"unsafe"
)

var (
	crypt32       = syscall.NewLazyDLL("crypt32.dll")
	kernel32      = syscall.NewLazyDLL("kernel32.dll")
	user32        = syscall.NewLazyDLL("user32.dll")
	procProtect   = crypt32.NewProc("CryptProtectData")
	procUnprotect = crypt32.NewProc("CryptUnprotectData")
	procLocalFree = kernel32.NewProc("LocalFree")
	procMsgBox    = user32.NewProc("MessageBoxW")
)

type dataBlob struct {
	cbData uint32
	pbData *byte
}

const cryptprotectUIForbidden = 0x1

var entropy = []byte("Sol Light remembered key")

func blobOf(b []byte) *dataBlob {
	if len(b) == 0 {
		return &dataBlob{}
	}
	return &dataBlob{cbData: uint32(len(b)), pbData: &b[0]}
}

func (b *dataBlob) bytes() []byte {
	out := make([]byte, b.cbData)
	copy(out, unsafe.Slice(b.pbData, b.cbData))
	return out
}

func dpapiAvailable() bool { return procProtect.Find() == nil }

// protectKey locks the key to this Windows account using DPAPI, so the remembered
// key is useless if the data folder is copied off this computer or opened by another user.
func protectKey(key []byte) ([]byte, error) {
	var out dataBlob
	r, _, err := procProtect.Call(uintptr(unsafe.Pointer(blobOf(key))), 0, uintptr(unsafe.Pointer(blobOf(entropy))), 0, 0,
		cryptprotectUIForbidden, uintptr(unsafe.Pointer(&out)))
	if r == 0 {
		return nil, err
	}
	defer procLocalFree.Call(uintptr(unsafe.Pointer(out.pbData)))
	return out.bytes(), nil
}

func unprotectKey(b []byte) ([]byte, error) {
	if len(b) == 0 {
		return nil, errors.New("empty")
	}
	var out dataBlob
	r, _, err := procUnprotect.Call(uintptr(unsafe.Pointer(blobOf(b))), 0, uintptr(unsafe.Pointer(blobOf(entropy))), 0, 0,
		cryptprotectUIForbidden, uintptr(unsafe.Pointer(&out)))
	if r == 0 {
		return nil, err
	}
	defer procLocalFree.Call(uintptr(unsafe.Pointer(out.pbData)))
	return out.bytes(), nil
}

// openWindow opens Sol Light in its own app-style window using Edge (or Chrome),
// with a private profile so nothing mixes with your normal browsing.
// windowBrowsers: the browsers on this PC that can show Sol Light's window (Chromium-based ones,
// which open a page as an app window). Edge comes with Windows and is the default.
var windowKinds = []struct{ ID, Name string }{{"edge", "Microsoft Edge"}, {"brave", "Brave"}, {"chrome", "Google Chrome"}}

func windowBrowserPath(id string) string {
	for _, b := range knownBrowsers {
		if b.ID == id {
			return browserPath(b.Rel)
		}
	}
	return ""
}

func windowBrowsers() []browserInfo {
	var out []browserInfo
	for _, k := range windowKinds {
		if windowBrowserPath(k.ID) != "" {
			out = append(out, browserInfo{k.ID, k.Name})
		}
	}
	return out
}

// openWindow opens Sol Light in an app window of the chosen browser (pref: "edge", "brave",
// "chrome"; empty means Edge), falling back to the others, then to the default browser.
func openWindow(url, profile, pref string, control bool) (*winProc, error) {
	for _, id := range windowOrder(pref) {
		p := windowBrowserPath(id)
		if p == "" {
			continue
		}
		w, err := startWindow(p, []string{"--app=" + url, "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required",
			"--disable-background-timer-throttling", "--disable-renderer-backgrounding",
			"--disable-backgrounding-occluded-windows", "--disable-sync", "--window-size=1320,880",
			// lighter: no extensions, no background services, no spare process waiting around
			"--disable-extensions", "--disable-component-extensions-with-background-pages",
			"--disable-default-apps", "--disable-domain-reliability", "--no-pings", "--disable-breakpad", "--disable-background-mode",
			"--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,SpareRendererForSitePerProcess,MediaRouter,DialMediaRouteProvider,Translate,OptimizationHints,AutofillServerCommunication,InterestFeedContentSuggestions,msEdgeShopping,msUndersideButton,EdgeCollections,msEdgeSidebarV2"}, url, control)
		if err != nil {
			continue
		}
		return w, nil
	}
	return nil, shellOpen(url)
}

// openWebWindow shows a web page in a plain window of the chosen browser: no tabs or address
// bar, its own profile (kept apart from Sol Light's), so sign-ins there stay there.
func openWebWindow(url, profile, pref string) error {
	for _, id := range windowOrder(pref) {
		if p := windowBrowserPath(id); p != "" {
			return exec.Command(p, "--app="+url, "--user-data-dir="+profile, "--no-first-run", "--no-default-browser-check", "--window-size=1200,860").Start()
		}
	}
	return shellOpen(url)
}

func setStartup(on bool, exe string) error {
	key := `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
	if on {
		return regSetString(key, "Sol Light", `"`+exe+`"`)
	}
	regDelete(key, "Sol Light")
	return nil
}

func showError(msg string) {
	t, _ := syscall.UTF16PtrFromString("Sol Light")
	m, _ := syscall.UTF16PtrFromString(msg)
	procMsgBox.Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), 0x10)
}

var (
	procFlashWindowEx = user32.NewProc("FlashWindowEx")
	procGetClassNameW = user32.NewProc("GetClassNameW")
)

type flashInfo struct {
	cbSize    uint32
	hwnd      uintptr
	dwFlags   uint32
	uCount    uint32
	dwTimeout uint32
}

// One shared window-walker. Windows only allows a program a limited number of these callbacks,
// so it is made once and reused; making a new one each time ran out after a few hours.
var (
	enumMu    sync.Mutex
	enumVisit func(hwnd uintptr)
	enumCB    = syscall.NewCallback(func(hwnd uintptr, _ uintptr) uintptr {
		if v, _, _ := procIsWindowVisible.Call(hwnd); v != 0 && enumVisit != nil {
			enumVisit(hwnd)
		}
		return 1
	})
)

// eachWindow calls fn for every visible top-level window.
func eachWindow(fn func(hwnd uintptr)) {
	enumMu.Lock()
	defer enumMu.Unlock()
	enumVisit = fn
	procEnumWindows.Call(enumCB, 0)
	enumVisit = nil
}

func windowText(hwnd uintptr) string {
	n, _, _ := procGetWindowTextLen.Call(hwnd)
	if n == 0 || n > 512 {
		return ""
	}
	buf := make([]uint16, n+1)
	procGetWindowTextW.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), n+1)
	return syscall.UTF16ToString(buf)
}

// flashTaskbar makes the Sol Light window's taskbar button blink until it's clicked.
func flashTaskbar() {
	eachWindow(func(hwnd uintptr) {
		cls := make([]uint16, 64)
		procGetClassNameW.Call(hwnd, uintptr(unsafe.Pointer(&cls[0])), 64)
		if syscall.UTF16ToString(cls) != "Chrome_WidgetWin_1" || !strings.Contains(windowText(hwnd), "Sol Light") {
			return
		}
		fi := flashInfo{hwnd: hwnd, dwFlags: 0x2 | 0xC} // FLASHW_TRAY | FLASHW_TIMERNOFG
		fi.cbSize = uint32(unsafe.Sizeof(fi))
		procFlashWindowEx.Call(uintptr(unsafe.Pointer(&fi)))
	})
}

// Browsers Sol Light knows how to find, so links can open in the one you use.
var knownBrowsers = []struct{ ID, Name, Rel, Prog string }{
	{"brave", "Brave", `BraveSoftware\Brave-Browser\Application\brave.exe`, "Brave"},
	{"chrome", "Chrome", `Google\Chrome\Application\chrome.exe`, "ChromeHTML"},
	{"firefox", "Firefox", `Mozilla Firefox\firefox.exe`, "Firefox"},
	{"vivaldi", "Vivaldi", `Vivaldi\Application\vivaldi.exe`, "Vivaldi"},
	{"opera", "Opera", `Programs\Opera\opera.exe`, "Opera"},
	{"edge", "Edge", `Microsoft\Edge\Application\msedge.exe`, "MSEdge"},
}

func browserPath(rel string) string {
	for _, env := range []string{"LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"} {
		if base := os.Getenv(env); base != "" {
			p := filepath.Join(base, rel)
			if _, err := os.Stat(p); err == nil {
				return p
			}
		}
	}
	return ""
}

// defaultBrowser names the browser Windows opens web links with.
func defaultBrowser() string {
	prog := strings.ToLower(regGet(`HKCU\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice`, "ProgId"))
	if prog == "" {
		return ""
	}
	for _, b := range knownBrowsers {
		if strings.Contains(prog, strings.ToLower(b.Prog)) {
			return b.Name
		}
	}
	return "another browser"
}

type browserInfo struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func listBrowsers() ([]browserInfo, string) {
	var out []browserInfo
	for _, b := range knownBrowsers {
		if browserPath(b.Rel) != "" {
			out = append(out, browserInfo{b.ID, b.Name})
		}
	}
	return out, defaultBrowser()
}

// openURL opens a web link in the chosen browser. "auto" means Brave when it's
// installed, otherwise whatever Windows uses for links.
func openURL(u, browser string) error {
	if browser == "" || browser == "auto" {
		browser = "brave"
		if browserPath(knownBrowsers[0].Rel) == "" {
			browser = "default"
		}
	}
	if browser != "default" {
		for _, b := range knownBrowsers {
			if b.ID == browser {
				if p := browserPath(b.Rel); p != "" {
					return exec.Command(p, u).Start()
				}
			}
		}
	}
	return shellOpen(u)
}

// refreshIcons tells Explorer to redraw program icons, so the new Sol Light icon shows up
// instead of the copy Windows kept of the old one.
func refreshIcons() {
	notify := syscall.NewLazyDLL("shell32.dll").NewProc("SHChangeNotify")
	if exe, err := os.Executable(); err == nil {
		if p, err := syscall.UTF16PtrFromString(exe); err == nil {
			notify.Call(0x2000, 0x5, uintptr(unsafe.Pointer(p)), 0) // SHCNE_UPDATEITEM, SHCNF_PATHW: this file changed
		}
	}
	notify.Call(0x08000000, 0, 0, 0) // SHCNE_ASSOCCHANGED
}

const defaultWindowBrowser = "edge"
