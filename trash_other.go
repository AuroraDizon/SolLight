//go:build !windows

package main

import "errors"

func recycleOK() bool { return false }

func recycle(string) error { return errors.New("no Recycle Bin here") }

func hideTrashDir(string) {}
