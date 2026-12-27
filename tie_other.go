//go:build !windows

package main

import "os"

// On a Linux server, systemd ends ffmpeg together with Sol Light.
func tie(*os.Process) {}
