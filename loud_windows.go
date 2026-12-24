package main

// Intercom on the PC: turn the speakers on and up while a message plays, then put them back.
// Uses the Windows Core Audio volume control (IAudioEndpointVolume) through plain COM calls.

import (
	"math"
	"runtime"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

type comGUID struct {
	a    uint32
	b, c uint16
	d    [8]byte
}

var (
	ole32            = syscall.NewLazyDLL("ole32.dll")
	coInitializeEx   = ole32.NewProc("CoInitializeEx")
	coUninitialize   = ole32.NewProc("CoUninitialize")
	coCreateInstance = ole32.NewProc("CoCreateInstance")

	clsidMMDeviceEnumerator = comGUID{0xBCDE0395, 0xE52F, 0x467C, [8]byte{0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E}}
	iidIMMDeviceEnumerator  = comGUID{0xA95664D2, 0x9614, 0x4F35, [8]byte{0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6}}
	iidIAudioEndpointVolume = comGUID{0x5CDF2C82, 0x841E, 0x4546, [8]byte{0x97, 0x22, 0x0C, 0xF7, 0x40, 0x78, 0x22, 0x9A}}
)

func comCall(obj uintptr, slot int, args ...uintptr) uintptr {
	// read the object's method table through a pointer view of obj (keeps go vet happy)
	o := *(**struct{ vtbl *[64]uintptr })(unsafe.Pointer(&obj))
	fn := o.vtbl[slot]
	r, _, _ := syscall.SyscallN(fn, append([]uintptr{obj}, args...)...)
	return r
}

// withVolume runs f with the default speakers' volume control.
func withVolume(f func(vol uintptr)) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	coInitializeEx.Call(0, 0)
	defer coUninitialize.Call()
	var en uintptr
	if r, _, _ := coCreateInstance.Call(uintptr(unsafe.Pointer(&clsidMMDeviceEnumerator)), 0, 0x17, uintptr(unsafe.Pointer(&iidIMMDeviceEnumerator)), uintptr(unsafe.Pointer(&en))); r != 0 || en == 0 {
		return
	}
	defer comCall(en, 2)
	var dev uintptr
	if comCall(en, 4, 0 /*eRender*/, 0 /*eConsole*/, uintptr(unsafe.Pointer(&dev))) != 0 || dev == 0 {
		return
	}
	defer comCall(dev, 2)
	var vol uintptr
	if comCall(dev, 3, uintptr(unsafe.Pointer(&iidIAudioEndpointVolume)), 0x17, 0, uintptr(unsafe.Pointer(&vol))) != 0 || vol == 0 {
		return
	}
	defer comCall(vol, 2)
	f(vol)
}

var loud struct {
	sync.Mutex
	n       int
	changed bool
	muted   int32
	level   float32
	timer   *time.Timer
}

const loudLevel = 0.8 // at least this loud while someone is talking

func loudStart() {
	loud.Lock()
	defer loud.Unlock()
	loud.n++
	if loud.timer != nil {
		loud.timer.Stop()
	}
	loud.timer = time.AfterFunc(2*time.Minute, func() { loudReset() }) // never leave it turned up
	if loud.n > 1 {
		return
	}
	withVolume(func(vol uintptr) {
		var m int32
		var lv float32
		comCall(vol, 15, uintptr(unsafe.Pointer(&m)))
		comCall(vol, 9, uintptr(unsafe.Pointer(&lv)))
		loud.muted, loud.level, loud.changed = m, lv, false
		if m != 0 {
			comCall(vol, 14, 0, 0)
			loud.changed = true
		}
		if lv < loudLevel {
			comCall(vol, 7, uintptr(math.Float32bits(loudLevel)), 0)
			loud.changed = true
		}
	})
}

func loudStop() {
	loud.Lock()
	if loud.n > 0 {
		loud.n--
	}
	n := loud.n
	loud.Unlock()
	if n == 0 {
		loudReset()
	}
}

func loudReset() {
	loud.Lock()
	defer loud.Unlock()
	loud.n = 0
	if loud.timer != nil {
		loud.timer.Stop()
		loud.timer = nil
	}
	if !loud.changed {
		return
	}
	loud.changed = false
	withVolume(func(vol uintptr) {
		comCall(vol, 7, uintptr(math.Float32bits(loud.level)), 0)
		if loud.muted != 0 {
			comCall(vol, 14, 1, 0)
		}
	})
}
