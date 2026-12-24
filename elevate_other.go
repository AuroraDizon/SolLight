//go:build !windows

package main

import (
	"errors"
	"os"
)

func isElevated() bool { return os.Geteuid() == 0 }

func runElevated(exe string, args []string) error {
	return errors.New("only on Windows")
}
