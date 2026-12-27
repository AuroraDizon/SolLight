package main

import (
	"log"
	"os"
	"sync"
	"syscall"
	"unsafe"
)

var (
	procCreateJobObject    = kernel32.NewProc("CreateJobObjectW")
	procSetInformationJob  = kernel32.NewProc("SetInformationJobObject")
	procAssignProcessToJob = kernel32.NewProc("AssignProcessToJobObject")

	tieOnce sync.Once
	tieJob  uintptr // never closed by us: Windows closes it when Sol Light ends, and ends what's in it
)

type jobLimits struct { // JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	PerProcessUserTimeLimit, PerJobUserTimeLimit int64
	LimitFlags                                   uint32
	MinimumWorkingSetSize, MaximumWorkingSetSize uintptr
	ActiveProcessLimit                           uint32
	Affinity                                     uintptr
	PriorityClass, SchedulingClass               uint32
	IoInfo                                       [6]uint64
	ProcessMemoryLimit, JobMemoryLimit           uintptr
	PeakProcessMemoryUsed, PeakJobMemoryUsed     uintptr
}

// tie makes a helper program (ffmpeg) end when Sol Light does, also when that crashes or is ended in
// Task Manager. Otherwise it went on unseen, and slowed down everything converted after that.
func tie(p *os.Process) {
	tieOnce.Do(func() {
		j, _, err := procCreateJobObject.Call(0, 0)
		if j == 0 {
			log.Printf("make smaller: no job object: %v", err)
			return
		}
		l := jobLimits{LimitFlags: 0x2000} // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
		if r, _, err := procSetInformationJob.Call(j, 9, uintptr(unsafe.Pointer(&l)), unsafe.Sizeof(l)); r == 0 {
			log.Printf("make smaller: job object: %v", err)
			return
		}
		tieJob = j
	})
	if tieJob == 0 {
		return
	}
	h, err := syscall.OpenProcess(0x0100|0x0001, false, uint32(p.Pid)) // PROCESS_SET_QUOTA, PROCESS_TERMINATE
	if err != nil {
		return // it has already finished
	}
	defer syscall.CloseHandle(h)
	if r, _, err := procAssignProcessToJob.Call(tieJob, uintptr(h)); r == 0 {
		log.Printf("make smaller: couldn't tie ffmpeg to Sol Light: %v", err)
	}
}
