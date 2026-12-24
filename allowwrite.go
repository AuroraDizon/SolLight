package main

/* sudo sollight --allow-write "/srv/media" ["/other/folder" ...]

   On Linux the server runs as its own "sollight" account inside a systemd sandbox that keeps
   everything read-only except its data folder. That's safe, but Server files can't rename, move or
   delete anything. This one command opens a folder up for writing: it gives the sollight account
   read and write access (ACLs, also for files added later), lets it pass through the folders above,
   adds the folder to the service's ReadWritePaths in a drop-in file, and restarts the server. */

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

func allowWrite(paths []string, service, account string) int {
	if runtime.GOOS != "linux" {
		fmt.Println("--allow-write is for Linux servers. On Windows, start the server with \"Run at startup\" (it runs as the SYSTEM account and can change files on the PC's own drives).")
		return 1
	}
	if os.Geteuid() != 0 {
		fmt.Println("Run it with sudo:  sudo sollight --allow-write \"/path/to/folder\"")
		return 1
	}
	if len(paths) == 0 {
		fmt.Println("Say which folder:  sudo sollight --allow-write \"/path/to/folder\"")
		return 1
	}
	if exec.Command("id", account).Run() != nil {
		fmt.Printf("There's no %q account on this computer. Use --account with the one the server runs as (the User= line of its .service file).\n", account)
		return 1
	}
	if _, err := exec.LookPath("setfacl"); err != nil {
		fmt.Println("Installing the acl package (for setfacl)…")
		if out, err := exec.Command("apt-get", "install", "-y", "acl").CombinedOutput(); err != nil {
			fmt.Printf("Couldn't install it: %s\nInstall the \"acl\" package, then run this again.\n", strings.TrimSpace(string(out)))
			return 1
		}
	}
	run := func(name string, args ...string) error {
		out, err := exec.Command(name, args...).CombinedOutput()
		if err != nil {
			return fmt.Errorf("%s %s: %s", name, strings.Join(args, " "), strings.TrimSpace(string(out)))
		}
		return nil
	}
	var done []string
	for _, p := range paths {
		abs, err := filepath.Abs(strings.TrimSpace(p))
		if err != nil {
			fmt.Println("Not a path:", p)
			return 1
		}
		if st, err := os.Stat(abs); err != nil || !st.IsDir() {
			fmt.Println("There's no folder at", abs)
			return 1
		}
		if abs == "/" {
			fmt.Println("Giving the whole computer is too much for one step. Pick the folders you need, like /home or /mnt/storage.")
			return 1
		}
		fmt.Println("Letting", account, "change files in", abs, "(this can take a while for big folders)…")
		for _, args := range [][]string{{"-R", "-m", "u:" + account + ":rwX", abs}, {"-R", "-d", "-m", "u:" + account + ":rwX", abs}} {
			if err := run("setfacl", args...); err != nil {
				fmt.Println("Couldn't:", err)
				return 1
			}
		}
		for d := filepath.Dir(abs); d != "/" && d != "."; d = filepath.Dir(d) { // folders above: just passing through
			run("setfacl", "-m", "u:"+account+":x", d)
		}
		done = append(done, abs)
	}
	dir := "/etc/systemd/system/" + service + ".service.d"
	conf := filepath.Join(dir, "sollight-write.conf")
	old, _ := os.ReadFile(conf)
	have := map[string]bool{}
	lines := []string{}
	for _, l := range strings.Split(string(old), "\n") {
		if strings.HasPrefix(l, "ReadWritePaths=") {
			p := strings.Trim(strings.TrimPrefix(l, "ReadWritePaths="), "\"")
			if !have[p] {
				have[p] = true
				lines = append(lines, l)
			}
		}
	}
	for _, p := range done {
		if !have[p] {
			have[p] = true
			lines = append(lines, "ReadWritePaths=\""+p+"\"")
		}
	}
	os.MkdirAll(dir, 0o755)
	body := "# Folders Sol Light may change (added by sollight --allow-write)\n[Service]\n" + strings.Join(lines, "\n") + "\n"
	if err := os.WriteFile(conf, []byte(body), 0o644); err != nil {
		fmt.Println("Couldn't write", conf+":", err)
		return 1
	}
	if err := run("systemctl", "daemon-reload"); err != nil {
		fmt.Println(err)
	}
	if err := run("systemctl", "restart", service); err != nil {
		fmt.Println("Saved, but restarting the server didn't work:", err)
		fmt.Println("Restart it yourself:  sudo systemctl restart", service)
		return 1
	}
	fmt.Println("Done. Sol Light can now change files in:", strings.Join(done, ", "))
	return 0
}
