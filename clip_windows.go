package main

// The Windows clipboard, read and written by the app itself, so copy and paste in Sol Light's
// window (the Terminal above all) never depend on the browser's clipboard permission.

import (
	"errors"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

var (
	clipUser32       = syscall.NewLazyDLL("user32.dll")
	clipKernel32     = syscall.NewLazyDLL("kernel32.dll")
	openClipboard    = clipUser32.NewProc("OpenClipboard")
	closeClipboard   = clipUser32.NewProc("CloseClipboard")
	emptyClipboard   = clipUser32.NewProc("EmptyClipboard")
	getClipboardData = clipUser32.NewProc("GetClipboardData")
	setClipboardData = clipUser32.NewProc("SetClipboardData")
	globalAlloc      = clipKernel32.NewProc("GlobalAlloc")
	globalFree       = clipKernel32.NewProc("GlobalFree")
	globalLock       = clipKernel32.NewProc("GlobalLock")
	globalUnlock     = clipKernel32.NewProc("GlobalUnlock")
)

const cfUnicodeText = 13

// another program may have the clipboard open for a moment: try for about half a second
func clipOpen() error {
	for i := 0; i < 25; i++ {
		if r, _, _ := openClipboard.Call(0); r != 0 {
			return nil
		}
		time.Sleep(20 * time.Millisecond)
	}
	return errors.New("the clipboard is busy")
}

func clipRead() (string, error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := clipOpen(); err != nil {
		return "", err
	}
	defer closeClipboard.Call()
	h, _, _ := getClipboardData.Call(cfUnicodeText)
	if h == 0 {
		return "", nil // no text on it
	}
	p, _, _ := globalLock.Call(h)
	if p == 0 {
		return "", errors.New("couldn't read the clipboard")
	}
	defer globalUnlock.Call(h)
	var u []uint16
	for i := uintptr(0); i < 1<<24; i += 2 {
		c := *(*uint16)(unsafe.Add(unsafe.Pointer(nil), p+i)) //nolint:govet // memory owned by Windows
		if c == 0 {
			break
		}
		u = append(u, c)
	}
	return syscall.UTF16ToString(u), nil
}

func clipWrite(s string) error {
	u, err := syscall.UTF16FromString(s)
	if err != nil {
		return err
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := clipOpen(); err != nil {
		return err
	}
	defer closeClipboard.Call()
	emptyClipboard.Call()
	h, _, _ := globalAlloc.Call(0x0002, uintptr(len(u)*2)) // GMEM_MOVEABLE
	if h == 0 {
		return errors.New("out of memory")
	}
	p, _, _ := globalLock.Call(h)
	if p == 0 {
		globalFree.Call(h)
		return errors.New("couldn't write the clipboard")
	}
	copy(unsafe.Slice((*uint16)(unsafe.Add(unsafe.Pointer(nil), p)), len(u)), u) //nolint:govet
	globalUnlock.Call(h)
	if r, _, _ := setClipboardData.Call(cfUnicodeText, h); r == 0 {
		globalFree.Call(h)
		return errors.New("couldn't write the clipboard")
	}
	return nil
}
