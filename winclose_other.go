//go:build !windows

package main

import "time"

// Elsewhere the window's browser ends with its last window, or when its control pipe closes.
func (d *Desk) endBrowser(string, time.Duration) {}
func (d *Desk) clearLeftover(string)             {}
func (d *Desk) watchClosed()                     {}
func askFrozen() string                          { return "wait" }
func unaskFrozen()                               {}
