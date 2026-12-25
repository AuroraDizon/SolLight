//go:build !windows

package main

import (
	"os"
	"os/exec"
)

// startControlled starts the browser with its DevTools pipe on file descriptors 3 (it reads) and
// 4 (it writes), as --remote-debugging-pipe expects.
func startControlled(path string, args []string, origin string) (*winProc, error) {
	r1, w1, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	r2, w2, err := os.Pipe()
	if err != nil {
		r1.Close()
		w1.Close()
		return nil, err
	}
	cmd := exec.Command(path, args...)
	cmd.ExtraFiles = []*os.File{r1, w2}
	err = cmd.Start()
	r1.Close()
	w2.Close()
	if err != nil {
		w1.Close()
		r2.Close()
		return nil, err
	}
	w := &winProc{p: cmd.Process, done: make(chan struct{})}
	go func() { cmd.Wait(); w1.Close(); r2.Close(); close(w.done) }()
	w.cdp = newCDP(w1, r2, origin)
	return w, nil
}
