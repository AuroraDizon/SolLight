package main

import "testing"

func TestUnderDir(t *testing.T) {
	for _, c := range []struct {
		p, d string
		ok   bool
	}{{"/", "/", true}, {"/a", "/", true}, {"/srv/a", "/srv", true}, {"/srv2", "/srv", false}, {"/srv", "/srv", true}} {
		if underDir(c.p, c.d) != c.ok {
			t.Errorf("%q in %q", c.p, c.d)
		}
	}
}
