//go:build !windows

package main

import "errors"

func clipRead() (string, error) { return "", errors.New("not on this system") }
func clipWrite(string) error    { return errors.New("not on this system") }
