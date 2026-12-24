//go:build windows

package main

// Finding a game that isn't from Steam: look at the programs with a window open and see whether
// one lives where game stores install games (Epic, GOG, Ubisoft, EA, Xbox app, Battle.net, Riot,
// Rockstar, Amazon, itch, Steam libraries on other drives), or is a well-known game that installs
// on its own (Minecraft, Roblox, League of Legends and so on).

import (
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"unsafe"
)

var (
	procGetWindowThreadProcessID = user32.NewProc("GetWindowThreadProcessId")
	procIsIconic                 = user32.NewProc("IsIconic")
	kernel32Games                = syscall.NewLazyDLL("kernel32.dll")
	procOpenProcess              = kernel32Games.NewProc("OpenProcess")
	procQueryFullProcessImage    = kernel32Games.NewProc("QueryFullProcessImageNameW")
	procCloseHandle              = kernel32Games.NewProc("CloseHandle")
)

// folders game stores put games in: the game's own folder comes right after the matched part
var gameFolders = regexp.MustCompile(`(?i)\\(?:steamapps\\common|epic games|gog galaxy\\games|gog games|ubisoft game launcher\\games|ubisoft\\ubisoft game launcher\\games|ea games|origin games|xboxgames|windowsapps|rockstar games|amazon games\\library|itch\\apps|riot games|battle\.net\\games|games)\\([^\\]+)\\`)

// store folders that hold the launchers themselves, not games
var notGames = map[string]bool{"launcher": true, "epic online services": true, "riot client": true, "ea desktop": true, "launcher-helper": true,
	"rockstar games launcher": true, "social club": true, "directx": true, "redist": true, "_commonredist": true, "steamworks shared": true,
	"galaxyclient": true, "microsoft.windowscommunicationsapps": true}

// well-known games by program name, whatever folder they're in
var knownGameExes = map[string]string{
	"minecraft.windows.exe": "Minecraft", "minecraftlauncher.exe": "", "robloxplayerbeta.exe": "Roblox",
	"league of legends.exe": "League of Legends", "valorant-win64-shipping.exe": "VALORANT",
	"wow.exe": "World of Warcraft", "wowclassic.exe": "World of Warcraft Classic", "overwatch.exe": "Overwatch 2",
	"diablo iv.exe": "Diablo IV", "hearthstone.exe": "Hearthstone", "fortniteclient-win64-shipping.exe": "Fortnite",
	"genshinimpact.exe": "Genshin Impact", "starrail.exe": "Honkai: Star Rail", "zenlesszonezero.exe": "Zenless Zone Zero",
	"ffxiv_dx11.exe": "Final Fantasy XIV", "gw2-64.exe": "Guild Wars 2", "eldenring.exe": "Elden Ring",
	"osu!.exe": "osu!", "pathofexile_x64.exe": "Path of Exile", "pathofexile.exe": "Path of Exile",
	"rocketleague.exe": "Rocket League", "gta5.exe": "Grand Theft Auto V", "rdr2.exe": "Red Dead Redemption 2",
	"cs2.exe": "Counter-Strike 2", "dota2.exe": "Dota 2", "eso64.exe": "The Elder Scrolls Online",
	"lostark.exe": "Lost Ark", "destiny2.exe": "Destiny 2", "apex_legends.exe": "Apex Legends", "r5apex.exe": "Apex Legends",
	"thesims4.exe": "The Sims 4", "ts4_x64.exe": "The Sims 4", "stardew valley.exe": "Stardew Valley",
}

func processPath(hwnd uintptr) string {
	var pid uint32
	procGetWindowThreadProcessID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
	if pid == 0 {
		return ""
	}
	h, _, _ := procOpenProcess.Call(0x1000, 0, uintptr(pid)) // PROCESS_QUERY_LIMITED_INFORMATION
	if h == 0 {
		return ""
	}
	defer procCloseHandle.Call(h)
	buf := make([]uint16, 1024)
	n := uint32(len(buf))
	if r, _, _ := procQueryFullProcessImage.Call(h, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&n))); r == 0 {
		return ""
	}
	return syscall.UTF16ToString(buf[:n])
}

var verSuffix = regexp.MustCompile(`(?i)[_\.]?\d+(\.\d+)+.*$`)

// gameName turns a game's folder ("BaldursGate3", "Hades II", "Microsoft.MinecraftUWP_1.21...") into a name to show
func gameName(folder, title string) string {
	t := strings.TrimSpace(title)
	if t != "" && len(t) <= 60 && !strings.ContainsAny(t, "\\/") {
		return t // the game's own window title is usually its proper name
	}
	f := verSuffix.ReplaceAllString(folder, "")
	if i := strings.LastIndex(f, "."); i > 0 && strings.Contains(f, "_") { // Xbox app package names
		f = f[i+1:]
	}
	if j := strings.Index(f, "_"); j > 0 {
		f = f[:j]
	}
	return strings.TrimSpace(f)
}

// otherGame finds a game running with a window open, from any store.
func otherGame() string {
	found := ""
	eachWindow(func(hwnd uintptr) {
		if found != "" {
			return
		}
		if m, _, _ := procIsIconic.Call(hwnd); m != 0 { // minimised: not playing it right now
			return
		}
		p := processPath(hwnd)
		if p == "" {
			return
		}
		exe := strings.ToLower(filepath.Base(p))
		if name, ok := knownGameExes[exe]; ok {
			if name != "" {
				found = name
			}
			return
		}
		if m := gameFolders.FindStringSubmatch(p); m != nil {
			folder := m[1]
			if notGames[strings.ToLower(folder)] || strings.Contains(strings.ToLower(exe), "launcher") || strings.Contains(strings.ToLower(exe), "crashreport") {
				return
			}
			if strings.Contains(strings.ToLower(p), `\windowsapps\`) && !strings.Contains(strings.ToLower(p), `\xboxgames\`) {
				// Store apps: only ones that are games (the Xbox app puts those in XboxGames)
				return
			}
			found = gameName(folder, windowText(hwnd))
		}
	})
	return found
}
