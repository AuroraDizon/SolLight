package main

import (
	"strings"
	"syscall"
	"unsafe"
)

var procIsUserAnAdmin = syscall.NewLazyDLL("shell32.dll").NewProc("IsUserAnAdmin")

// isElevated: this copy of Sol Light runs with administrator rights.
func isElevated() bool {
	r, _, _ := procIsUserAnAdmin.Call()
	return r != 0
}

// runElevated starts exe through Windows' own "allow this app to make changes?" prompt.
// It returns once the person has answered: an error when they said no.
func runElevated(exe string, args []string) error {
	q := make([]string, len(args))
	for i, a := range args {
		q[i] = syscall.EscapeArg(a)
	}
	verb, _ := syscall.UTF16PtrFromString("runas")
	f, _ := syscall.UTF16PtrFromString(exe)
	p, _ := syscall.UTF16PtrFromString(strings.Join(q, " "))
	r, _, _ := procShellExecute.Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(f)), uintptr(unsafe.Pointer(p)), 0, 1)
	if r <= 32 {
		return syscall.Errno(r)
	}
	return nil
}
