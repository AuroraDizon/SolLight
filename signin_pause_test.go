package main

import (
	"testing"
	"time"
)

// A few wrong passwords never lock anyone out; they only make the next tries slower.
func TestSignInPause(t *testing.T) {
	a := &Accounts{fails: map[string][]time.Time{}, turn: map[string]time.Time{}}
	wrong := func(n int) {
		a.fails["x"], a.turn = nil, map[string]time.Time{}
		for range n {
			a.fails["x"] = append(a.fails["x"], time.Now())
		}
	}
	for _, c := range []struct {
		n    int
		want time.Duration
	}{{0, 0}, {4, 0}, {5, time.Second}, {6, 2 * time.Second}, {8, 8 * time.Second}, {9, 15 * time.Second}, {500, 15 * time.Second}} {
		wrong(c.n)
		if d, ok := a.pause("x"); !ok || d > c.want || d < c.want-200*time.Millisecond {
			t.Errorf("after %d wrong ones: %v %v", c.n, d, ok)
		}
	}
	// many at once wait for each other, and don't pile up without end
	wrong(20)
	last, turned := time.Duration(0), 0
	for range 50 {
		d, ok := a.pause("x")
		if !ok {
			turned++
			continue
		}
		if d < last+14*time.Second {
			t.Errorf("two tries within %v", d-last)
		}
		last = d
	}
	if turned != 47 {
		t.Errorf("%d turned away", turned)
	}
	if d, ok := a.pause("y"); d != 0 || !ok {
		t.Error("another address has to wait too")
	}
}
