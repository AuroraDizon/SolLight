// signrelease writes the two files a release needs for one-click updates: SolLight-update.json
// (the version and the SHA-256 of each program) and SolLight-update.json.sig (an Ed25519
// signature of it). The apps only install an update whose list is signed by the key they know.
//
//	go run ./tools/signrelease -key update.key -version 1.0.1 -out DIR FILE...
//	go run ./tools/signrelease -newkey update.key      (once: makes a key, prints its public half)
//
// Keep the key file private and out of git; whoever has it can sign updates.
package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

func main() {
	keyPath := flag.String("key", "update.key", "the private key file")
	newKey := flag.String("newkey", "", "make a new key in this file and print its public key")
	version := flag.String("version", "", "the release's version, like 1.0.1")
	out := flag.String("out", ".", "folder to write SolLight-update.json and .sig into")
	flag.Parse()
	if *newKey != "" {
		if _, err := os.Stat(*newKey); err == nil {
			die("%s already exists; not replacing it", *newKey)
		}
		pub, priv, _ := ed25519.GenerateKey(rand.Reader)
		if err := os.WriteFile(*newKey, []byte(base64.StdEncoding.EncodeToString(priv.Seed())+"\n"), 0600); err != nil {
			die("%v", err)
		}
		fmt.Println("public key:", base64.StdEncoding.EncodeToString(pub))
		return
	}
	if *version == "" || flag.NArg() == 0 {
		die("give -version and the files to list")
	}
	raw, err := os.ReadFile(*keyPath)
	if err != nil {
		die("%v", err)
	}
	seed, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(raw)))
	if err != nil || len(seed) != ed25519.SeedSize {
		die("%s isn't an update key", *keyPath)
	}
	priv := ed25519.NewKeyFromSeed(seed)
	files := map[string]string{}
	for _, p := range flag.Args() {
		f, err := os.Open(p)
		if err != nil {
			die("%v", err)
		}
		h := sha256.New()
		io.Copy(h, f)
		f.Close()
		files[filepath.Base(p)] = hex.EncodeToString(h.Sum(nil))
	}
	body, _ := json.MarshalIndent(map[string]any{"app": "sollight", "version": strings.TrimPrefix(*version, "v"), "files": files}, "", "  ")
	sig := ed25519.Sign(priv, body)
	must(os.WriteFile(filepath.Join(*out, "SolLight-update.json"), body, 0644))
	must(os.WriteFile(filepath.Join(*out, "SolLight-update.json.sig"), []byte(base64.StdEncoding.EncodeToString(sig)+"\n"), 0644))
	fmt.Println("public key:", base64.StdEncoding.EncodeToString(priv.Public().(ed25519.PublicKey)))
}

func must(err error) {
	if err != nil {
		die("%v", err)
	}
}

func die(f string, a ...any) {
	fmt.Fprintf(os.Stderr, "signrelease: "+f+"\n", a...)
	os.Exit(1)
}
