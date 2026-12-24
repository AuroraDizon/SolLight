<p align="center">
  <img src="docs/screenshots/logo.png" width="180" alt="Sol Light logo: a gold cross in a ring, over a starry night sky">
</p>

# Sol Light

**Welcome to Sol Light an all-in-one multimedia chat system.** One small server program on a computer
at home (or a rented server) holds everything. There are apps available for Windows, Android, Linux, and functional through web browsers.

Chat, a forum, notebooks and journals sit next to your own film, music, comic and book collection,
so you can watch, listen and read together. No company accounts, no ads and no tracking. Your
server, your rules.

> **Public beta.** Sol Light works and is used every day, but it's new to the public. Expect rough
> edges, and please [report what you find](#reporting-problems). Back up your server's data folder
> before updating.

![Four friends watching a film together in Sol Light, with the room's chat beside it](docs/screenshots/watch-together.jpg)

## A look around

| ![A room's chat beside a menu of films](docs/screenshots/chat-and-movies.jpg)<br>Chat and Watch, side by side | ![A shelf of book covers beside the book club's chat](docs/screenshots/read.jpg)<br>Read: your books and comics |
|:---:|:---:|
| ![A forum post with a picture of the planets lined up over a ridge](docs/screenshots/forum.jpg)<br>**Forum, for things worth keeping** | ![A shared notebook page with the music player open](docs/screenshots/notebook-and-music.jpg)<br>**Notebook and Music** |

![The sign-in screen: the Sol Light logo over a starry sky](docs/screenshots/sign-in.jpg)

On a phone:

![Sol Light on a phone: signing in, chat, Watch and the forum](docs/screenshots/phones.jpg)

<sub>People, messages, films, music and artwork in these pictures are made up for the demo. The books are public-domain classics with covers drawn for it.</sub>

## Two editions in one program

| | **Sol Light Locked** | **Sol Light** |
|---|---|---|
| Privacy | End-to-end encrypted. The server can't read chats, notebooks or journals. | The server holds the rooms' keys, so moderators can remove posts. |
| Joining a room | With the room's secret phrase | The server adds you; no phrases |
| Where it works | Your home network and [Tailscale](https://tailscale.com) | Anywhere on the internet, with free automatic HTTPS |
| Start it with | `--edition locked` (the default) | `--edition open --domain chat.example.com` |

Journals are end-to-end encrypted in both editions: only your own devices have the key.

## What's in it

**Talking**
- Rooms with chat, reactions, bookmarks, GIFs, a forum, a shared notebook and a whiteboard
- Pop any tab (Watch, Read, Forum, Notebook...) out into its own window
- Voice channels with push-to-talk, video calls and screen sharing
- Friends with friend codes, even on other Sol Light servers (`K7QM-2XPA@https://their.server`)
- Profiles with a banner, status, about text and links, and a name card when you hover over someone
- An optional intercom that comes through on phones even on silent (off until each person turns it on)

**Watching, listening and reading**
- **Watch**, **Music** and **Read**: your server's videos, music, comics and ebooks, in the app
- Watch together in sync, listen together from a shared queue, and play YouTube or Vimeo links together
- Menus you arrange yourself, covers, playlists, and where you left off on every device
- Read aloud with natural-sounding voices that run on your own server
- Share a library with a friend on another server

**Running the server**
- An admin panel for accounts and roles, invite codes, media folders and switching features on or off
- Optional **Server files**: a two-pane file manager for tidying media folders, with batch renaming,
  a Trash for putting deleted files back, copies and moves you can stop, and **Make smaller / convert** for videos (H.265, AV1 or H.264,
  using the graphics card when there is one)
- An optional in-app **Terminal** (SSH)
- Bug reports from inside the app, with a screenshot you can black out first
- An update check against this project's releases

## Download

Get the newest release from the [Releases page](https://github.com/AuroraDizon/SolLight/releases).

| You want | Download |
|---|---|
| The app on a Windows PC | `SolLight.exe` |
| A server on Windows | `SolLightServer.exe` and the `.bat` files |
| A server on Linux | `sollight` (or `sollight-arm64` for a Raspberry Pi) |
| The app on Linux | `SolLight-linux.tar.gz` |
| The app on Android | `SolLight.apk` |

**Windows will warn you** that the app is from an unknown publisher ("Windows protected your PC").
That's because Sol Light isn't signed with a paid certificate yet, not because something is wrong.
Press **More info**, then **Run anyway**. Some antivirus programs are also wary of new programs
written in Go. All the source code is here if you'd like to check it or build it yourself.

**Android** asks you to allow installing apps from your browser or file manager, because Sol Light
isn't on the Play Store.

## Getting started

**The full step-by-step guide is in [docs/GUIDE.md](docs/GUIDE.md):** installing on Windows, Linux
and Android, the first admin account, media folders, reaching the server from outside, inviting
people, updating, backups, keeping a server safe, and troubleshooting.

The short version:

1. Start the server. On Windows, double-click `Start Sol Light Server (Locked).bat`. On Linux, the
   guide shows how to set up the systemd service.
2. Open `http://localhost:47901` on the server computer and make the first account. **It becomes
   the admin.** From another device, the first account may need the **setup code** that the server
   shows when it starts (Sol Light Locked asks on every other device; Sol Light asks from outside
   the home network).
3. In **Admin › Media folders**, add your video, music, comic and book folders. Install **ffmpeg** on
   the server so every video plays.
4. Make invite codes in the Admin panel and send them to your people, with the server's address.
5. Away from home: **Tailscale** for Sol Light Locked, or a **domain name** with ports 80 and 443
   forwarded for Sol Light.

### Server options

| Option | What it does |
|---|---|
| `--server` | run as the server (without it, the program is the app) |
| `--edition locked` / `open` | which edition (see above) |
| `--listen 0.0.0.0:47901` | address and port (default: this computer only) |
| `--domain chat.example.com` | open edition: automatic HTTPS on ports 80 and 443 |
| `--data /var/lib/sollight` | where everything is kept |
| `--video "Name=/path"` | share a folder of videos in Watch (repeat for more) |
| `--music "Name=/path"` | share a folder of music |
| `--comics "Name=/path"`, `--books "Name=/path"` | share comics (cbz, cbr, pdf) and ebooks (epub, pdf, txt) |
| `--upload-music "Name=/path"` | a music folder allowed accounts can upload into |
| `--turn-port 3479` | the relay that helps calls through firewalls (0 turns it off) |
| `--reset-password NAME --password NEW` | give an account a new password (stop the server first) |
| `--allow-write "/path"` | Linux, with sudo: let Server files change files in that folder |

Media folders can also be added in the app (Admin › Media folders) instead of with these options.

## Known problems in the beta

- **Not signed on Windows**, so Windows SmartScreen warns on first start (see [Download](#download)).
- **Phone battery:** Sol Light keeps a connection open so messages arrive at once. On some phones that
  uses more battery than other chat apps. Settings › Look › "Stars twinkle" off saves a little.
- **Converting videos with the graphics card** is new and has had very little testing on real cards.
  If a conversion fails, convert on the server instead.
- **English only** for now.
- **Video sites inside the Android app:** YouTube and the other video players shown in Watch run inside
  the app's window. Only well-known video sites are shown this way.
- **Big video calls** get heavy past a handful of people, because every device sends to every other one.

## Reporting problems

- **From the app:** Settings › Help and updates › **Report a bug** (or Ctrl+Shift+B on a PC). It goes
  to your server's admins, with a screenshot you can black out first.
- **On GitHub:** [open an issue](https://github.com/AuroraDizon/SolLight/issues). Say which app and
  which build (Settings › Help and updates shows both), and what you did just before.
- **Chat with us** on the [Sol Light Discord](https://discord.gg/v7X4qz9tAx).
- **Security problems:** please don't post them in public. See [SECURITY.md](SECURITY.md).

## Building from source

Needs Go 1.24 or newer. The web app in `web/` is built into the program.

```sh
go build -o sollight .                                           # Linux / macOS
GOOS=windows go build -ldflags "-H windowsgui" -o SolLight.exe . # Windows app
GOOS=windows go build -o SolLightServer.exe .                    # Windows server (with a console)
GOOS=linux GOARCH=arm64 go build -o sollight-arm64 .
android/build.sh                                                 # Android (see the script for what it needs)
```

Leave Windows builds unstripped (no `-ldflags "-s -w"`): stripped Go programs are flagged by
antivirus software far more often. The Windows icon and version details come from
`rsrc_windows_amd64.syso`. After changing `sollight.ico` or the version, remake it with
`python3 tools/winres.py sollight.ico 1.0.2`.

The Android build makes its own signing key the first time (`android/key.jks`, with its password in
`android/key.pass`). Keep both safe and private: updates to the app must be signed with the same key.

For one-click updates, each release also carries `SolLight-update.json` and its signature, made with
`go run ./tools/signrelease -key update.key -version 1.0.2 -out DIR SolLight.exe SolLight.apk sollight sollight-arm64`.
The apps only install what that key signed (its public half is in `update.go`). Keep `update.key`
private and out of git.

## Making your own version

Sol Light is MIT licensed, so you're welcome to fork it, change it and share your version. To have
your copies check your own releases for updates, set your repository (`owner/name`) in
**Admin › Server › Project on GitHub**. Release tags look like `v1.0.0`. The update check only sees
full releases, not ones marked "pre-release". For one-click updates, make your own update key
(`go run ./tools/signrelease -newkey update.key`) and put the public key it prints in `update.go`.

Pull requests are welcome too. Small, focused changes are the easiest to look at.

## License

MIT. See [LICENSE](LICENSE). The bundled fonts keep their own licenses (`web/fonts/LICENSES.txt`),
and so do the other libraries in `web/vendor` (`web/vendor/LICENSES.txt`). Natural voices are
downloaded by each server's admin, and the app shows each voice's license.
