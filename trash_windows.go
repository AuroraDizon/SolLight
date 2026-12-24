package main

import (
	"errors"
	"fmt"
	"os"
	"syscall"
	"unsafe"
)

var procSHFileOperation = syscall.NewLazyDLL("shell32.dll").NewProc("SHFileOperationW")

// SHFILEOPSTRUCTW (64-bit Windows lays it out with natural alignment)
type shFileOp struct {
	hwnd     uintptr
	wFunc    uint32
	pFrom    *uint16
	pTo      *uint16
	fFlags   uint16
	aborted  int32
	mappings uintptr
	title    *uint16
}

func recycleOK() bool { return true }

// recycle puts a file or folder in the Windows Recycle Bin. Where a drive has no Recycle Bin (some
// network and removable drives), Windows itself asks on the PC before deleting it for good.
func recycle(path string) error {
	p, err := syscall.UTF16FromString(path)
	if err != nil {
		return err
	}
	p = append(p, 0) // a list of names, ended by an empty one
	const foDelete, fofSilent, fofNoConfirmation, fofAllowUndo, fofNoErrorUI, fofWantNukeWarning = 3, 0x4, 0x10, 0x40, 0x400, 0x4000
	op := shFileOp{wFunc: foDelete, pFrom: &p[0], fFlags: fofSilent | fofNoConfirmation | fofAllowUndo | fofNoErrorUI | fofWantNukeWarning}
	r, _, _ := procSHFileOperation.Call(uintptr(unsafe.Pointer(&op)))
	if op.aborted != 0 {
		return errors.New("kept (deleting it for good was turned down)")
	}
	if r != 0 {
		return fmt.Errorf("error %#x", r)
	}
	if _, err := os.Lstat(path); err == nil {
		return errors.New("it's still there")
	}
	return nil
}

// hideTrashDir: the trash folder is hidden in Explorer too
func hideTrashDir(p string) {
	if u, err := syscall.UTF16PtrFromString(p); err == nil {
		syscall.SetFileAttributes(u, syscall.FILE_ATTRIBUTE_HIDDEN)
	}
}
