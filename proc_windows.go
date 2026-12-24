package main

import (
	"os/exec"
	"syscall"
)

// quiet: helper programs (ffmpeg) run without a black console window popping up
func quiet(c *exec.Cmd) *exec.Cmd {
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	return c
}
