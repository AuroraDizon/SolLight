package main

// Automatic HTTPS for the Sol Light edition: give the server a web address (--domain) that
// points at it, open ports 80 and 443, and it gets and renews a free Let's Encrypt
// certificate by itself.

import (
	"crypto/tls"
	"log"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/crypto/acme/autocert"
)

func editionName() string {
	if edition == "open" {
		return "Sol Light"
	}
	return "Sol Light Locked"
}

// placeholderDomain: the example domain from the start files, or nothing like a real one.
func placeholderDomain(d string) bool {
	d = strings.ToLower(strings.TrimSpace(d))
	if d == "" {
		return false
	}
	for _, x := range strings.Split(d, ",") {
		x = strings.TrimSpace(x)
		if x == "example.com" || strings.HasSuffix(x, ".example.com") || strings.HasSuffix(x, ".example") ||
			x == "your.domain" || !strings.Contains(x, ".") || strings.ContainsAny(x, " /:") {
			return true
		}
	}
	return false
}

func serveTLS(h http.Handler, domain, dir string) {
	domains := strings.Split(domain, ",")
	m := &autocert.Manager{
		Prompt:     autocert.AcceptTOS,
		HostPolicy: autocert.HostWhitelist(domains...),
		Cache:      autocert.DirCache(filepath.Join(dir, "certs")),
	}
	go func() {
		srv := &http.Server{Addr: ":80", Handler: m.HTTPHandler(nil), ReadHeaderTimeout: 15 * time.Second}
		log.Printf("https: answering certificate checks and sending visitors to https on port 80")
		if err := srv.ListenAndServe(); err != nil {
			log.Printf("https: port 80: %v (certificates can't be renewed without it)", err)
		}
	}()
	srv := &http.Server{Addr: ":443", Handler: h, ReadHeaderTimeout: 15 * time.Second,
		TLSConfig: &tls.Config{GetCertificate: m.GetCertificate, MinVersion: tls.VersionTLS12, NextProtos: []string{"h2", "http/1.1", "acme-tls/1"}}}
	log.Printf("https: serving https://%s", domains[0])
	if err := srv.ListenAndServeTLS("", ""); err != nil {
		log.Fatal(err)
	}
}
