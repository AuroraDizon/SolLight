package main

import (
	"encoding/binary"
	"os"
	"strings"
	"syscall"
	"unsafe"
)

// startupInfo is STARTUPINFOW with the two reserved fields the C runtime uses to hand open file
// descriptors to a child (Go's syscall.StartupInfo hides them).
type startupInfo struct {
	Cb            uint32
	Reserved      *uint16
	Desktop       *uint16
	Title         *uint16
	X, Y          uint32
	XSize, YSize  uint32
	XCountChars   uint32
	YCountChars   uint32
	FillAttribute uint32
	Flags         uint32
	ShowWindow    uint16
	CbReserved2   uint16
	LpReserved2   *byte
	StdInput      syscall.Handle
	StdOutput     syscall.Handle
	StdErr        syscall.Handle
}

var procCreateProcessW = syscall.NewLazyDLL("kernel32.dll").NewProc("CreateProcessW")

// startControlled starts the browser with its DevTools pipe. Chromium reads the pipe from C
// runtime descriptors 3 and 4, which Windows programs receive through STARTUPINFO's reserved
// block: a count, one flag byte per descriptor, then one handle per descriptor.
func startControlled(path string, args []string, origin string) (*winProc, error) {
	syscall.ForkLock.Lock() // no other program started meanwhile may pick up these handles
	sa := &syscall.SecurityAttributes{Length: uint32(unsafe.Sizeof(syscall.SecurityAttributes{})), InheritHandle: 1}
	var childR, ourW, ourR, childW syscall.Handle
	if err := syscall.CreatePipe(&childR, &ourW, sa, 0); err != nil {
		syscall.ForkLock.Unlock()
		return nil, err
	}
	if err := syscall.CreatePipe(&ourR, &childW, sa, 0); err != nil {
		syscall.CloseHandle(childR)
		syscall.CloseHandle(ourW)
		syscall.ForkLock.Unlock()
		return nil, err
	}
	syscall.SetHandleInformation(ourW, syscall.HANDLE_FLAG_INHERIT, 0)
	syscall.SetHandleInformation(ourR, syscall.HANDLE_FLAG_INHERIT, 0)

	const n, fopen, fpipe = 5, 0x01, 0x08
	hsize := int(unsafe.Sizeof(syscall.Handle(0)))
	block := make([]byte, 4+n+n*hsize)
	binary.LittleEndian.PutUint32(block, n)
	put := func(i int, h syscall.Handle, flags byte) {
		block[4+i] = flags
		off := 4 + n + i*hsize
		if hsize == 8 {
			binary.LittleEndian.PutUint64(block[off:], uint64(h))
		} else {
			binary.LittleEndian.PutUint32(block[off:], uint32(h))
		}
	}
	for i := 0; i < 3; i++ {
		put(i, syscall.InvalidHandle, 0)
	}
	put(3, childR, fopen|fpipe)
	put(4, childW, fopen|fpipe)

	parts := []string{syscall.EscapeArg(path)}
	for _, a := range args {
		parts = append(parts, syscall.EscapeArg(a))
	}
	cmdline, _ := syscall.UTF16PtrFromString(strings.Join(parts, " "))
	si := &startupInfo{CbReserved2: uint16(len(block)), LpReserved2: &block[0]}
	si.Cb = uint32(unsafe.Sizeof(*si))
	var pi syscall.ProcessInformation
	r, _, e := procCreateProcessW.Call(0, uintptr(unsafe.Pointer(cmdline)), 0, 0, 1, uintptr(syscall.CREATE_UNICODE_ENVIRONMENT), 0, 0,
		uintptr(unsafe.Pointer(si)), uintptr(unsafe.Pointer(&pi)))
	syscall.CloseHandle(childR)
	syscall.CloseHandle(childW)
	syscall.ForkLock.Unlock()
	if r == 0 {
		syscall.CloseHandle(ourW)
		syscall.CloseHandle(ourR)
		return nil, e
	}
	syscall.CloseHandle(pi.Thread)
	proc, err := os.FindProcess(int(pi.ProcessId))
	syscall.CloseHandle(pi.Process)
	if err != nil {
		syscall.CloseHandle(ourW)
		syscall.CloseHandle(ourR)
		return nil, err
	}
	pw, pr := os.NewFile(uintptr(ourW), "cdp-w"), os.NewFile(uintptr(ourR), "cdp-r")
	w := &winProc{p: proc, done: make(chan struct{})}
	go func() { proc.Wait(); pw.Close(); pr.Close(); close(w.done) }()
	w.cdp = newCDP(pw, pr, origin)
	return w, nil
}
