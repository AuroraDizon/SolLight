package main

// Windows draws a taskbar button with the picture its shortcut names, also the shortcut Windows makes by
// itself for each app, whatever icon the window has. That one keeps pointing at the program it was made
// with: once that folder is gone the button is a blank page, and after a move it shows an old icon.

import (
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"syscall"
	"unsafe"
)

var (
	pinCoCreate     = syscall.NewLazyDLL("ole32.dll").NewProc("CoCreateInstance")
	pinChangeNotify = syscall.NewLazyDLL("shell32.dll").NewProc("SHChangeNotify")
	pinVersion      = syscall.NewLazyDLL("version.dll")
	pinInfoSize     = pinVersion.NewProc("GetFileVersionInfoSizeW")
	pinInfo         = pinVersion.NewProc("GetFileVersionInfoW")
	pinInfoValue    = pinVersion.NewProc("VerQueryValueW")

	clsidShellLink = winGUID{0x00021401, 0, 0, [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
	iidShellLink   = winGUID{0x000214F9, 0, 0, [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
	iidPersistFile = winGUID{0x0000010B, 0, 0, [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}

	ownProgram = regexp.MustCompile(`(?i)^sol ?light( ?\(\d+\)| - copy( \(\d+\))?)?\.exe$`) // not SolLightServer.exe
)

// pinPlaces are the folders with shortcuts of the taskbar and the Start menu.
func pinPlaces() []string {
	d, err := os.UserConfigDir()
	if err != nil {
		return nil
	}
	q := filepath.Join(d, `Microsoft\Internet Explorer\Quick Launch\User Pinned`)
	dirs := []string{filepath.Join(q, "TaskBar"), filepath.Join(q, "StartMenu"), filepath.Join(d, `Microsoft\Windows\Start Menu\Programs`)}
	more, _ := filepath.Glob(filepath.Join(q, `ImplicitAppShortcuts\*`)) // the ones Windows makes by itself
	return append(dirs, more...)
}

// fixPins makes Sol Light's own shortcuts in these folders open this copy and show this icon. One that
// opens a newer version, or another program of the same name, is left alone. The thread must be ready
// for COM.
func fixPins(dirs []string, exe, icon string) {
	changed := false
	for _, d := range dirs {
		files, _ := filepath.Glob(filepath.Join(d, "*.lnk"))
		for _, f := range files {
			l, ok := readShortcut(f)
			if !ok || !ownProgram.MatchString(filepath.Base(l.path)) || l.args != "" {
				continue
			}
			if strings.EqualFold(l.path, exe) && strings.EqualFold(l.icon, icon) && l.index == 0 {
				continue
			}
			if _, err := os.Stat(l.path); err == nil {
				if name, v := productOf(l.path); name != "Sol Light" || newerVersion(v, appVersion) {
					continue
				}
			}
			if pointShortcut(f, exe, icon) {
				changed = true
				if p, err := syscall.UTF16PtrFromString(f); err == nil {
					pinChangeNotify.Call(0x2000, 0x5, uintptr(unsafe.Pointer(p)), 0) // this file changed
				}
			}
		}
	}
	if changed {
		pinChangeNotify.Call(0x08000000, 0, 0, 0) // forget the icons you remember
	}
}

// productOf gives a program's name and version, as its file says.
func productOf(path string) (name, version string) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return
	}
	size, _, _ := pinInfoSize.Call(uintptr(unsafe.Pointer(p)), 0)
	if size == 0 {
		return
	}
	b := make([]byte, size)
	if r, _, _ := pinInfo.Call(uintptr(unsafe.Pointer(p)), 0, size, uintptr(unsafe.Pointer(&b[0]))); r == 0 {
		return
	}
	get := func(what string) string {
		key, _ := syscall.UTF16PtrFromString(`\StringFileInfo\040904B0\` + what)
		var s *uint16
		var n uint32
		if r, _, _ := pinInfoValue.Call(uintptr(unsafe.Pointer(&b[0])), uintptr(unsafe.Pointer(key)), uintptr(unsafe.Pointer(&s)), uintptr(unsafe.Pointer(&n))); r == 0 || n == 0 {
			return ""
		}
		return syscall.UTF16ToString(unsafe.Slice(s, n))
	}
	name, version = get("ProductName"), get("ProductVersion")
	runtime.KeepAlive(b)
	return
}

// shellObj is an object of Windows'; call uses its nth function.
type shellObj struct{ vtbl *[32]uintptr }

//
//go:uintptrescapes
func (o *shellObj) call(n int, args ...uintptr) bool {
	r, _, _ := syscall.SyscallN(o.vtbl[n], append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)...)
	return int32(r) >= 0
}

// newShortcut gives an empty shortcut and what reads and writes its file.
func newShortcut() (sl, pf *shellObj) {
	if r, _, _ := pinCoCreate.Call(uintptr(unsafe.Pointer(&clsidShellLink)), 0, 1, uintptr(unsafe.Pointer(&iidShellLink)), uintptr(unsafe.Pointer(&sl))); int32(r) < 0 || sl == nil {
		return nil, nil
	}
	if !sl.call(0, uintptr(unsafe.Pointer(&iidPersistFile)), uintptr(unsafe.Pointer(&pf))) || pf == nil {
		sl.call(2)
		return nil, nil
	}
	return
}

type shortcut struct {
	path, args, icon string
	index            int32
}

func readShortcut(file string) (l shortcut, ok bool) {
	sl, pf := newShortcut()
	if sl == nil {
		return
	}
	defer sl.call(2) // Release
	defer pf.call(2)
	name, err := syscall.UTF16PtrFromString(file)
	if err != nil || !pf.call(5, uintptr(unsafe.Pointer(name)), 0) {
		return
	}
	b := make([]uint16, 4096)
	text := func(n int, third unsafe.Pointer) string {
		b[0] = 0
		if !sl.call(n, uintptr(unsafe.Pointer(&b[0])), uintptr(len(b)), uintptr(third), 0) {
			return ""
		}
		return syscall.UTF16ToString(b)
	}
	l.path, l.args, l.icon = text(3, nil), text(10, nil), text(16, unsafe.Pointer(&l.index))
	return l, true
}

// pointShortcut changes what a shortcut opens and shows; the rest of it stays.
func pointShortcut(file, exe, icon string) bool {
	sl, pf := newShortcut()
	if sl == nil {
		return false
	}
	defer sl.call(2)
	defer pf.call(2)
	name, err1 := syscall.UTF16PtrFromString(file)
	to, err2 := syscall.UTF16PtrFromString(exe)
	dir, err3 := syscall.UTF16PtrFromString(filepath.Dir(exe))
	pic, err4 := syscall.UTF16PtrFromString(icon)
	if err1 != nil || err2 != nil || err3 != nil || err4 != nil {
		return false
	}
	return pf.call(5, uintptr(unsafe.Pointer(name)), 2) && // to read and write
		sl.call(20, uintptr(unsafe.Pointer(to))) && sl.call(9, uintptr(unsafe.Pointer(dir))) && sl.call(17, uintptr(unsafe.Pointer(pic)), 0) &&
		pf.call(6, uintptr(unsafe.Pointer(name)), 1)
}
