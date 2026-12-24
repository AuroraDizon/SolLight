//go:build !windows

package main

import (
	"os/exec"
	"syscall"
)

func quiet(c *exec.Cmd) *exec.Cmd { return c }

// detach: a program that keeps running on its own after Sol Light closes
func detach(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }
