package main

import "strings"

// canUpload: may this account add files to this library?
func (u *User) canUpload(l *mediaLib) bool {
	if u == nil || !l.Upload {
		return false
	}
	if u.is("admin") {
		return true
	}
	for _, n := range u.Upload {
		if n = strings.TrimSpace(n); n == "*" || strings.EqualFold(n, l.Name) || n == l.ID {
			return true
		}
	}
	return false
}
