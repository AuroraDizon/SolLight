package main

import (
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"testing"
	"unsafe"
)

// Shortcuts to an older copy, or one that's gone, are repaired; everything else is left alone.
func TestFixPins(t *testing.T) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	procCoInitializeEx.Call(0, 2)
	dir := t.TempDir()
	exe, icon := filepath.Join(dir, "new", "SolLight.exe"), filepath.Join(dir, "logo.ico")
	stranger := filepath.Join(dir, "other", "SolLight.exe") // of the same name, but not ours
	for _, p := range []string{exe, stranger} {
		os.MkdirAll(filepath.Dir(p), 0o700)
		os.WriteFile(p, []byte("x"), 0o600)
	}
	make := func(name, to, args string) string {
		sl, pf := newShortcut()
		if sl == nil {
			t.Fatal("no shortcuts here")
		}
		defer sl.call(2)
		defer pf.call(2)
		f := filepath.Join(dir, name+".lnk")
		u := func(s string) *uint16 { p, _ := syscall.UTF16PtrFromString(s); return p }
		if !sl.call(20, uintptr(unsafe.Pointer(u(to)))) || !sl.call(11, uintptr(unsafe.Pointer(u(args)))) || !pf.call(6, uintptr(unsafe.Pointer(u(f))), 1) {
			t.Fatal("couldn't make " + name)
		}
		return f
	}
	gone := make("gone", filepath.Join(dir, "old", "SolLight.exe"), "")
	kept := map[string]string{
		make("notes", filepath.Join(dir, "Notes.exe"), ""):                         filepath.Join(dir, "Notes.exe"),
		make("with options", filepath.Join(dir, "old", "SolLight.exe"), "-data x"): filepath.Join(dir, "old", "SolLight.exe"),
		make("stranger", stranger, ""):                                             stranger,
	}
	fixPins([]string{dir, filepath.Join(dir, "missing")}, exe, icon)
	if l, ok := readShortcut(gone); !ok || l.path != exe || l.icon != icon || l.index != 0 {
		t.Errorf("not repaired: %+v", l)
	}
	for f, to := range kept {
		if l, _ := readShortcut(f); l.path != to || l.icon != "" {
			t.Errorf("%s was changed: %+v", filepath.Base(f), l)
		}
	}
	if old := os.Getenv("SOLLIGHT_OLD"); old != "" { // a real earlier SolLight.exe
		f := make("older", old, "")
		fixPins([]string{dir}, exe, icon)
		if l, _ := readShortcut(f); l.path != exe || l.icon != icon {
			t.Errorf("an older version wasn't repaired: %+v", l)
		}
	}
}
