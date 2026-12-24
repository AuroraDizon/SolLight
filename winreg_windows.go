//go:build windows

package main

// Small helpers for the Windows registry and for opening links, through Windows itself
// (instead of running reg.exe or rundll32, which security software rightly finds suspicious).

import (
	"strings"
	"syscall"
	"unsafe"
)

var (
	advapi32          = syscall.NewLazyDLL("advapi32.dll")
	procRegSetValueEx = advapi32.NewProc("RegSetValueExW")
	procRegDeleteVal  = advapi32.NewProc("RegDeleteValueW")
	procRegCreateKey  = advapi32.NewProc("RegCreateKeyExW")
	procShellExecute  = syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
)

// splitKey turns `HKCU\Software\...` into the root key and the rest.
func splitKey(key string) (syscall.Handle, string) {
	root, rest, _ := strings.Cut(key, `\`)
	switch strings.ToUpper(root) {
	case "HKLM", "HKEY_LOCAL_MACHINE":
		return syscall.HKEY_LOCAL_MACHINE, rest
	default:
		return syscall.HKEY_CURRENT_USER, rest
	}
}

// regGet reads a text or number value; "" if it isn't there.
func regGet(key, value string) string {
	root, path := splitKey(key)
	var k syscall.Handle
	p, _ := syscall.UTF16PtrFromString(path)
	if syscall.RegOpenKeyEx(root, p, 0, syscall.KEY_READ, &k) != nil {
		return ""
	}
	defer syscall.RegCloseKey(k)
	v, _ := syscall.UTF16PtrFromString(value)
	var typ, n uint32
	if syscall.RegQueryValueEx(k, v, nil, &typ, nil, &n) != nil || n == 0 {
		return ""
	}
	buf := make([]byte, n)
	if syscall.RegQueryValueEx(k, v, nil, &typ, &buf[0], &n) != nil {
		return ""
	}
	switch typ {
	case syscall.REG_SZ, syscall.REG_EXPAND_SZ:
		u := unsafe.Slice((*uint16)(unsafe.Pointer(&buf[0])), n/2)
		return syscall.UTF16ToString(u)
	case syscall.REG_DWORD:
		if n >= 4 {
			d := uint32(buf[0]) | uint32(buf[1])<<8 | uint32(buf[2])<<16 | uint32(buf[3])<<24
			return "0x" + hex32(d)
		}
	}
	return ""
}

func hex32(d uint32) string {
	const digits = "0123456789abcdef"
	if d == 0 {
		return "0"
	}
	var b []byte
	for d > 0 {
		b = append([]byte{digits[d&15]}, b...)
		d >>= 4
	}
	return string(b)
}

func regSetString(key, value, data string) error {
	root, path := splitKey(key)
	p, _ := syscall.UTF16PtrFromString(path)
	var k syscall.Handle
	r, _, _ := procRegCreateKey.Call(uintptr(root), uintptr(unsafe.Pointer(p)), 0, 0, 0, uintptr(syscall.KEY_WRITE), 0, uintptr(unsafe.Pointer(&k)), 0)
	if r != 0 {
		return syscall.Errno(r)
	}
	defer syscall.RegCloseKey(k)
	v, _ := syscall.UTF16PtrFromString(value)
	d, _ := syscall.UTF16FromString(data)
	r, _, _ = procRegSetValueEx.Call(uintptr(k), uintptr(unsafe.Pointer(v)), 0, uintptr(syscall.REG_SZ), uintptr(unsafe.Pointer(&d[0])), uintptr(len(d)*2))
	if r != 0 {
		return syscall.Errno(r)
	}
	return nil
}

func regDelete(key, value string) {
	root, path := splitKey(key)
	p, _ := syscall.UTF16PtrFromString(path)
	var k syscall.Handle
	if syscall.RegOpenKeyEx(root, p, 0, syscall.KEY_WRITE, &k) != nil {
		return
	}
	defer syscall.RegCloseKey(k)
	v, _ := syscall.UTF16PtrFromString(value)
	procRegDeleteVal.Call(uintptr(k), uintptr(unsafe.Pointer(v)))
}

// shellOpen opens a link or file the way double-clicking it would.
func shellOpen(target string) error {
	verb, _ := syscall.UTF16PtrFromString("open")
	t, _ := syscall.UTF16PtrFromString(target)
	r, _, _ := procShellExecute.Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(t)), 0, 0, 1)
	if r <= 32 {
		return syscall.Errno(r)
	}
	return nil
}
