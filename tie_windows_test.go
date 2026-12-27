package main

import (
	"fmt"
	"os"
	"os/exec"
	"testing"
	"time"
)

// A helper program ends when Sol Light ends without any goodbye.
func TestTiedProgramEnds(t *testing.T) {
	if os.Getenv("SOLLIGHT_TIE_TEST") != "" {
		c := quiet(exec.Command("ping", "-n", "30", "127.0.0.1"))
		if err := c.Start(); err != nil {
			t.Fatal(err)
		}
		tie(c.Process)
		fmt.Println("PID", c.Process.Pid)
		me, _ := os.FindProcess(os.Getpid())
		me.Kill()
		select {}
	}
	k := exec.Command(os.Args[0], "-test.run", "TestTiedProgramEnds$")
	k.Env = append(os.Environ(), "SOLLIGHT_TIE_TEST=1")
	b, _ := k.Output()
	pid := 0
	if fmt.Sscanf(string(b), "PID %d", &pid); pid == 0 {
		t.Fatalf("no helper: %s", b)
	}
	p, err := os.FindProcess(pid)
	if err != nil {
		return // gone already
	}
	gone := make(chan bool)
	go func() { p.Wait(); close(gone) }()
	select {
	case <-gone:
	case <-time.After(5 * time.Second):
		p.Kill()
		t.Fatal("the helper is still running")
	}
}
