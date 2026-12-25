# Sol Light guide

Everything you need to set up a Sol Light server, install the apps, and keep both up to date.
It covers **Windows** and **Linux** (Ubuntu commands are shown; other Linux systems work the same way)
and the **Android** app.

**Contents**

1. [How Sol Light fits together](#1-how-sol-light-fits-together)
2. [Pick an edition](#2-pick-an-edition)
3. [Windows](#3-windows): [server](#windows-server), [ffmpeg](#ffmpeg-on-windows), [the app](#the-windows-app)
4. [Linux](#4-linux): [server](#linux-server), [ffmpeg](#ffmpeg-on-linux), [letting the server read your media](#letting-the-server-read-your-media), [the app](#the-linux-app)
5. [Android](#5-android)
6. [First start: the admin account](#6-first-start-the-admin-account)
7. [Media folders: Watch, Read and Music](#7-media-folders-watch-read-and-music)
8. [Letting people reach the server](#8-letting-people-reach-the-server)
9. [Inviting people](#9-inviting-people)
10. [**How to update**](#10-how-to-update)
11. [Backups, moving the data, a forgotten password](#11-backups-moving-the-data-a-forgotten-password)
12. [Ports at a glance](#12-ports-at-a-glance)
13. [Troubleshooting](#13-troubleshooting)

---

## 1. How Sol Light fits together

- **The server** is one program that runs on a computer that stays on (a home PC, a small Linux box,
  a Raspberry Pi). It keeps the accounts, rooms and messages, and plays your video, music, comic and
  ebook folders to everyone. You need one server for your group.
- **The apps** are what people use: the Windows app, the Linux app, the Android app, or simply a web
  browser pointed at the server's address.

Everything on a release page:

| File | What it is |
|---|---|
| `SolLightServer.exe`, `Start Sol Light Server (Locked).bat`, `Start Sol Light Server (Open).bat`, `Run at startup.ps1` | The server for Windows |
| `sollight` (or `sollight-arm64` for a Raspberry Pi), `sollight.service`, `sollight-open.service` | The server for Linux |
| `SolLight.exe` | The Windows app |
| `SolLight-linux.tar.gz` | The Linux app |
| `SolLight.apk` | The Android app |
| `SolLight-update.json`, `SolLight-update.json.sig` | The signed list of programs, for one-click updates in the apps |

The Linux server program and the Linux app are the same file: run with `--server` it's the server.

## 2. Pick an edition

The server runs as one of two editions. Both use the same program; the start option picks one.

| | **Sol Light Locked** | **Sol Light** (open) |
|---|---|---|
| Privacy | End-to-end encrypted: the server can't read chats, notebooks or journals | The server can read rooms, so moderators can remove posts |
| Joining a room | With the room's secret phrase | The admin or a moderator adds you |
| Reachable from | Your home network, and anywhere through [Tailscale](https://tailscale.com) | Anywhere on the internet |
| Needs | Nothing extra at home; Tailscale for away from home | A domain name and ports forwarded on your router |
| Start option | `--edition locked` | `--edition open --domain your.domain` |

Journals are end-to-end encrypted in both. If you're unsure, start with **Locked** at home: it needs
no router changes. The two editions keep separate data, so you can try the other one later.

---

## 3. Windows

### Windows server

1. Make a folder, for example `C:\Sol Light Server`, and put these in it:
   `SolLightServer.exe`, `Start Sol Light Server (Locked).bat`, `Start Sol Light Server (Open).bat`
   and `Run at startup.ps1`.
2. Double-click **Start Sol Light Server (Locked).bat** (or the Open one). A black window opens: that's
   the server. Leave it open. The notes at the top of each `.bat` file say how to change it.
3. Windows asks whether to let it through the firewall. Allow it on **Private networks**. Check that
   your home network is Private: Settings › Network & internet › your connection › Network profile
   type › Private.
4. If Windows shows "Windows protected your PC", press **More info › Run anyway** (see
   [Troubleshooting](#13-troubleshooting) about antivirus false alarms).
5. Go on to [First start](#6-first-start-the-admin-account).

Everything the server keeps (accounts, rooms, chat files) is in `C:\ProgramData\Sol Light Server`
(`C:\ProgramData\Sol Light Server (Open)` for the open edition). You can move it to another drive
later from the admin panel (section 11).

**Start the server with Windows (optional).** Once it works, close the black window. Open the
`Run at startup.ps1` file in Notepad first if you use the Open edition, and change the `$Args` line as
its notes say. Then open **Terminal (Admin)** (right-click the Start button) and run:

```powershell
powershell -ExecutionPolicy Bypass -File "C:\Sol Light Server\Run at startup.ps1"
```

The server now starts in the background whenever the PC starts, even before anyone signs in, and the
firewall is opened for it. To undo it: `Unregister-ScheduledTask -TaskName 'Sol Light Server'`.
Running at startup uses Windows' SYSTEM account, which can't see mapped network drives such as `Z:`,
so keep media folders on the PC's own drives (internal or USB).

### ffmpeg on Windows

ffmpeg lets the server play every kind of video and make the pictures in the Watch tab
([why](#which-videos-need-ffmpeg)).

1. Download the "release essentials" zip from [gyan.dev/ffmpeg/builds](https://www.gyan.dev/ffmpeg/builds/).
2. Open the zip, go into its `bin` folder, and copy **ffmpeg.exe** and **ffprobe.exe** into the same
   folder as `SolLightServer.exe`.
3. Restart the server. Admin › Media folders then says "ffmpeg: found".

### The Windows app

Put `SolLight.exe` anywhere (your Desktop, or `C:\Program Files\Sol Light`) and double-click it. It
opens in its own window and has its own button on the taskbar. On first start, type the server's
address (see [First start](#6-first-start-the-admin-account)), then sign in or make an account.

Settings › This device has the Windows extras:

- **Open Sol Light when you sign in to this computer.** With this on, Sol Light also keeps running
  in the background after you close its window, so notifications still arrive. Double-click
  `SolLight.exe` to bring the window back. With it off, closing the window quits Sol Light.
- **Show the game I'm playing / the show I'm watching** in your status (only the name is shared).
- **Sol Light's window opens in** (shown when Brave or Chrome is installed too): the window is
  Microsoft Edge by default, without tabs or an address bar. Pick Brave or Chrome to use that
  instead. Sol Light closes and opens again in the new one, bringing your rooms, settings and
  sign-in along; messages and pictures load again from the server.
- **Browse** (the globe button at the top): web pages inside Sol Light's window, with an address
  box (type an address or a search), back, forward and reload. It uses the same browser as the
  window, so nothing extra is installed. Right-click a link › **Open inside Sol Light**, or set
  Settings › Chat › Open links in › Inside Sol Light. **–** goes back to Sol Light while the page
  keeps playing. Some sites don't work inside another page (sign-ins especially); **⧉** opens the
  page in a plain window of its own instead.
- **⏻ Close Sol Light** (at the top of Settings) quits it completely, even when it's running in the background. **Sign out**, beside it, logs your account off the device instead.

---

## 4. Linux

### Linux server

Copy `sollight` (or `sollight-arm64` on a Raspberry Pi or other ARM computer) and the `.service` file
for your edition to the server, then in a terminal in that folder:

```sh
sudo install -m 755 sollight /usr/local/bin/sollight
sudo useradd --system --create-home --home-dir /var/lib/sollight sollight
sudo cp sollight.service /etc/systemd/system/sollight.service      # or sollight-open.service
sudo nano /etc/systemd/system/sollight.service                     # open edition: put your domain in
sudo systemctl daemon-reload
sudo systemctl enable --now sollight
```

(On ARM, use `sollight-arm64` in the first line; it's still installed as `/usr/local/bin/sollight`.)

Check it's running with `systemctl status sollight`, and watch its log with
`journalctl -u sollight -f`. Everything it keeps is in `/var/lib/sollight`.

If the server has a firewall (`ufw`), open the ports:

```sh
sudo ufw allow 47901/tcp && sudo ufw allow 3479                            # Locked
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 3479     # Sol Light (open)
```

Then go on to [First start](#6-first-start-the-admin-account).

### ffmpeg on Linux

```sh
sudo apt install ffmpeg
sudo systemctl restart sollight
```

### Letting the server read your media

The server runs as its own user, `sollight`, which must be allowed to read your media folders. Replace
`/srv/media` with your own folder (for example `/mnt/storage/Media` or `/home/yourname/Videos`),
keeping the quotes:

```sh
sudo apt install acl
sudo setfacl -R -m u:sollight:rX "/srv/media"
sudo setfacl -R -d -m u:sollight:rX "/srv/media"      # and to files added later
sudo -u sollight ls "/srv/media"                       # should list your files
```

- If `setfacl` says "Invalid argument", the `sollight` user doesn't exist yet: run the `useradd` line
  from [Linux server](#linux-server) first.
- Folders inside a home folder (`/home/...`) also need the home folder to be passable:
  `sudo setfacl -m u:sollight:x /home/yourname`.
- For folders people may **upload** into, use `rwX` instead of `rX`, add the folder to the
  `ReadWritePaths=` line in the `.service` file, then
  `sudo systemctl daemon-reload && sudo systemctl restart sollight`.

### The Linux app

```sh
tar xzf SolLight-linux.tar.gz
cd SolLight-linux
./install-linux-app.sh
```

It installs for your user only (no root needed) and adds Sol Light to your apps menu. It opens in its
own window if Chromium, Chrome, Brave or Edge is installed, otherwise in your normal browser. When
more than one is installed, Settings › This device › Sol Light's window opens in picks which.

---

## 5. Android

1. Copy `SolLight.apk` to the phone or tablet (or download it there) and open it.
2. Android asks to allow installing apps from that source (your browser or Files app): allow it.
   If Play Protect asks about an unknown app, choose to install anyway.
3. Open Sol Light, type the server's address, and sign in or make an account.
4. Allow notifications when asked, so new messages show up.

Worth knowing:

- **Videos** play in Sol Light's phone player by default (smoothest, and it plays the most files).
  To choose another player, use **Settings › Videos › Play videos in** (the same choice is
  under the video in Watch). You can pick Sol Light's in-app player (needed for "watch together"
  and chat over the video), any video app on the phone such as VLC or MX Player, or "Ask me which
  app each time". Another app gets a link to just that one video, which works for 12 hours. VLC
  and MX Player tell Sol Light where you stopped, so it still remembers your place.
- **Notifications while the app is closed:** Settings › This device › "Notify me when Sol Light is
  closed or the screen is off". "Instant notifications" under it is faster but uses a little more
  battery. If notifications stop after a while, press **Let it run** there: it opens Sol Light's
  page in Android's settings, where you choose **Battery › Unrestricted** so Android doesn't put
  Sol Light to sleep.
- **Battery:** a minute after you leave Sol Light, the app part stops working in the background
  (notifications, Intercom and music keep going in their own services; calls, voice channels,
  uploads and read-aloud keep it running). Opening Sol Light starts it again at once. The twinkling
  stars are drawn a few times a second only; **Settings › Look › Stars twinkle** off keeps them
  still and saves a little more.
- **Comics full screen:** in a comic or book, **Full screen** fills the whole phone screen. Back, or
  the ✕ in the corner, comes out of it.

---

## 6. First start: the admin account

Do this straight after starting the server for the first time, before you tell anyone the address:
**the first account made on a new server becomes its admin.**

Open the server's address in the app or a browser:

- On the server computer itself: `http://localhost:47901`.
- From another device at home (Locked, or Open without a domain yet): `http://<server's address>:47901`,
  for example `http://192.168.1.20:47901`. Find the address with `ipconfig` on Windows or
  `hostname -I` on Linux.
- Open edition with a domain: `https://your.domain`.

**The setup code.** So nobody else can claim a new server first, the first account can need a
**setup code**:

- **Sol Light Locked:** from any device except the server computer itself.
- **Sol Light (open):** from outside the server's home network.

The server shows it in its window or log when it starts with no accounts
(`sudo journalctl -u sollight` on Linux), and keeps it in `setup-code.txt` in its data folder. Type it
in the **Setup code** box. It stops working once the first account exists. Through `tailscale serve`
or a reverse proxy (Caddy, nginx), the code is always asked for.

Make the account, then open the **Admin** panel (the shield button at the top) and go through:

- **Server:** the server's name, who may make accounts (by invite code is the default), a message
  everyone sees, voice channel names, the largest file people may send, and where the data is kept.
  Files sent in rooms can be any size if you tick **No limit** (new servers start at 1 GB). Big files
  go up and down in locked 8 MB pieces, so they never have to fit in memory, a dropped connection
  carries on where it stopped, and **■ Stop** cancels. The server turns files away once its disk is
  down to 2 GB free.
- **Features:** switch parts of the app on or off for everyone. The Files tab starts off.
- **Media folders:** see the next section.
- **Chat media:** how long pictures and files sent in chat are kept. Videos can't be sent in chat.

### Off until you turn them on

- **GIFs** (Admin › Server › GIFs): a **GIF** button in chat, forum posts and forum comments, with
  GIFs from [GIPHY](https://giphy.com). It needs the server's own GIPHY key, which Sol Light doesn't
  come with: sign in at [developers.giphy.com](https://developers.giphy.com/dashboard/), create an
  **API** app, copy its key into Admin › Server › GIFs, and pick the highest rating allowed (PG-13
  unless you change it). A free key allows about 100 searches an hour for the whole server; GIPHY
  decides about bigger keys. **Privacy:** searches go from each device straight to GIPHY, and GIFs
  are shown from GIPHY, so GIPHY sees what's searched and people's internet addresses (GIPHY doesn't
  allow GIFs to be copied onto your server). GIFs play as soon as they appear, in both editions
  (Locked too), so GIPHY sees the internet address of every device that shows one. Anyone can turn
  off Settings › Chat › "Show GIFs straight away" on their device; GIFs from others then wait for a
  click. Leave the key empty to keep GIFs off.

- **Intercom** (Settings › Intercom, on each device): hold the 📢 button at the top and talk, and it
  plays out loud on the devices of people in the rooms you pick who have it on. It works like an
  emergency intercom: on a phone it plays as an alarm, so it comes through silent mode and Do Not
  Disturb even with the volume turned down (to get through Android's "Total silence" too, allow Sol
  Light in the Do Not Disturb access list); on a Windows PC it turns the speakers on and up while it
  plays, then puts them back. Sol Light shows this warning before turning it on. Phones play it with
  "Notify me when Sol Light is closed" on.
- **Chat bubbles over videos:** on phones, new messages pop up over the video while you watch (in
  the phone's player too). Turn them off in Settings › Chat. On PCs they're off until you turn on
  "Chat over videos".
- **Chat over games (Windows):** Settings › Chat › "Show new messages on top of the screen" and "Keep
  the chat box on top". The music pop-out over games is on unless you turn it off there.
- **Pop out a tab** (PC and browser): the **⧉** button beside split screen opens the tab you're on
  (Watch, Read, Forum, Notebook, Journal, Board or Files) in a window of its own, for a second screen
  or to keep chatting in the main window. The main window moves to another tab, so the same video
  isn't open twice. Close the window to put it away.
- **Notebook and Journal pages** save by themselves as you write. The **⋯** menu on a page has
  **Earlier versions**: the last 10, kept when someone else edits the page, when you come back to
  it after a pause, and every 10 minutes while you write. Open one to read it, then **Bring this
  version back** if you want it (the version it replaces is kept too).
- **Your profile:** press your name at the top, then **Edit profile**. You can add a banner (a wide
  picture across the top; a slider picks which part shows), a status line, an about text and up to 8
  links (social media, a website; YouTube, Instagram, Discord and the like get their own sign). The
  status is the same one as beside your name.
- **Name cards:** hover over someone's name or picture in chat, the people list, the forum or the
  journal and a small card shows their banner, status and the last few things they watched, read or
  listened to. Click the name (or **View profile** on the card) for their whole profile. On phones, tap
  the name or picture.
- **What others see:** your friends see what you watched, listened to and read lately, on your
  profile and your name card; others on your server see the rest of your profile without it. In
  Settings › Your account you can show it to everyone on the server too, or turn it off completely
  (that also clears what was kept).

## 7. Media folders: Watch, Read and Music

Watch (videos), Read (comics and ebooks) and Music show folders from the server's own disks.

1. Admin › **Media folders** › **Browse…**, find the folder, and press **Use this folder**. (Or type its
   path, such as `D:\Movies` on Windows or `/srv/media/Movies` on Linux.)
2. Give it the name people will see, pick what's in it, and press **Add folder**.

It shows up straight away for everyone. Folders inside it show up as folders (for example one folder
per TV show, with seasons inside). Episodes are sorted by their `S01E02` numbers when the names have
them.

**Pictures.** A picture named `poster.jpg`, `folder.jpg` or `cover.jpg` in a folder is used as its
cover, and a picture with a video's own name (`Movie.jpg` or `Movie-poster.jpg` beside `Movie.mp4`)
is that video's. A season or episode with no picture of its own shows its season's cover, or else the
show's. Only when there's no cover at all does the server take a picture from the video itself (this
needs ffmpeg; each picture is made once and kept). Those pictures also show while you drag along a
video's bar.

Pictures with other names are found too: `Film-poster.jpg`, `Film cover.png` or `Batman Forever.jpg`
beside `Batman Forever (1995).mkv`; a picture named like its folder; Plex and Kodi's
`season01-poster.jpg` in the show folder for its Season 1; or the only picture in a folder.

**Choosing a cover in the app.** Admins and managers see a 🖼 button
on each folder (hover over it on a PC) and beside each video, and in Read on each book and folder
(a book's picture is saved beside it as `<book name>-poster.jpg`). In Read, a folder (a comics
series, say) with no picture of its own shows the cover of the first book in it. Pick a JPG, PNG or WebP picture and
Sol Light saves it as `poster.jpg` in the folder, or as `<video name>-poster.jpg` beside the video,
so other media programs see it too. A picture already on the server can be made a cover from Server
files: its ⋯ menu › 🖼 Make it the cover… (for the folder, or for one video beside it). Press 🖼 again to choose another or remove it; removing only
deletes the picture Sol Light saved. The server needs to be allowed to write in that folder.

**Library pictures.** The big button for each library at the top of Watch and Read shows a picture:
one an admin picks with its 🖼 button (kept in the server's data folder, so the media folders can stay
read-only), or a `banner.jpg`, `fanart.jpg` or `backdrop.jpg` at the top of the library's folder, or
else the covers of the first few folders inside it. A wide picture (about 16 by 7) fits best.

**Movies in their own folders (Watch).** Keep each movie in a folder of its own with its picture
(`Movies/Marvel/Logan/Logan.mkv` and `poster.jpg`) and Watch shows it as its poster: one press plays
it. TV shows (folders with Season folders, or with several videos) open as usual.

**Menus (Watch).** The server's admins can lay out Watch however they like, without
moving anything on the disk. Press **🗂 Organize menus** (on Watch's first page, in a menu, or in a
folder). It has two sides like Server files: the server's video folders on the left, the menus on
the right.

- **F7 + New menu** makes a menu (or a submenu inside the one open on the right).
- On the left, tick movies and shows (☐; "Open ›" goes into a folder), open a menu on the right,
  and press **F5 Put in …**. Each thing lives in one menu only: putting it somewhere moves it, and the
  left side shows ✓ and the menu's name for everything already placed.
- On the right, tick things to **F6 Move** them (menus too), **↑ Move up / ↓ Move down** reorder, **★** use one's picture
  for the menu, **F2 Rename** a menu, or **F8 Take out** (nothing on the disk is deleted).
- Keys on a PC: Tab switches sides, ↑ ↓ move, Space ticks, Enter opens, Backspace goes up, Esc closes.

Everyone sees the menus on Watch's first page; the plain folders fold away under "▸ All folders".
To show **only** the menus, switch on Admin › Server › "Watch shows only the menus": then people see
just what was put in them, nothing appears by itself, and new files wait on the left side of the
organizer (tick "Only not placed yet" to see them; "☑ Select all" or Ctrl+A ticks everything on one side). Admins still see All folders.

**Play from a link.** Watch's **🔗 Play from a link** plays a YouTube, Vimeo, Dailymotion or Twitch
link inside Sol Light (in that site's own player, with its ads; a few owners only allow their
videos on their own site), or a link straight to a video file (.mp4, .webm, .m3u8). Netflix,
Disney+ and similar only play on their own sites, so those open in your browser. **🎉 Watch
together** works for YouTube, Vimeo and video files. It plays inside Watch, so it also goes in split
screen (**◫**, beside the notebook or whatever you pick). **⤢** fills the window, with new chat
messages floating over it and a box to answer; **–** makes it small in a corner; **⧉** pops it out
into its own window on a PC. On a phone, press and hold any link for Open, Copy link, Share and
Play in Watch.

**Music menus.** Music has menus too, made in the same organizer (**🗂 Organize menus** at the
top of Music's Library). In every organizer, each thing in a menu has **↑ ↓** buttons and a **⠿**
handle you can drag up or down (with a mouse or a finger).

**Listening together.** In the music player (♪), press **🎧 Listen together in <room>**. Everyone
in that room gets a "Listen with them" bar and, once they join, hears the same song at the same
moment. Anyone can play, pause, skip, move the time or change the **Queue** (use + beside a song for
"Play next" or "Add to the queue"), and the others follow whoever pressed last. On Android the
phone's own player plays, so it keeps going with the screen off. **Stop** leaves.

**Natural voices for reading aloud.** Read's 🔊 Read aloud uses the device's own voices, or
natural-sounding voices made by your Sol Light server, which sound the same on every phone and PC
and keep the book's text on your server. An admin adds them in **Admin › Server › Natural voices**:
press **Add** beside a voice and the server downloads Piper (a free speech program, MIT licence,
about 25 MB, the first time) and that voice (70 to 120 MB each). The list is grouped by accent
(British, Scottish, Irish, American), men and women apart. Many of the British, Scottish and Irish
voices are speakers from one shared set (VCTK, from the University of Edinburgh): the first one
downloads about 80 MB and the others from that set then add at once. Only voices that anyone may
use (public domain, CC0, the CMU licence, CC BY, CC BY-SA) are listed. They need no graphics card: a sentence takes a fraction of a
second on an ordinary server. Readers pick them under **Voice** (marked 🌟); when there are any,
they're the default. They're kept in the data folder under `voices`.

**Menus in Read too.** Read (books, comics, ebooks) has its own menus, kept apart from Watch's:
**🗂 Organize menus** on Read's first page opens the same organizer for the reading folders, with
Fill from a folder, submenus, ordering, Select all and Hide (from Read). Filling from a folder
brings in every book inside; a folder holding several books (a comics series, say) comes in as one
tile that opens it. Read's first page shows the menus, with "▸ All shelves" for the plain folders.

**Hide a folder from Watch.** In the organizer, tick a folder (or a whole media folder) on the left
and press **🙈 Hide from Watch**. It no longer shows on Watch's pages for anyone, admins included,
and menus that fill from the folder above it leave it out. Admins still find it in the organizer
(marked 🙈) and in Server files, so it can be sorted there, and anything in it can still be put in
a menu by hand. **👁 Show on Watch** brings it back. Handy for a "Temp" or "To sort" folder.

**Fill a menu from folders (like Plex).** The quickest way: open the menu on Watch and press
**📂 Fill from a folder…**, open the folder you want, then choose **All its videos in one list**
(every movie and show inside, however deep) or **Keep its subfolders** (each folder inside shows as
its own tile). In the organizer you can do the same: open a menu on the right, tick one or more folders (or a
whole media folder) on the left, and press **F9 📂 Fill from folders**. The menu then shows every
video inside those folders and their subfolders, and new files show up there by themselves. A movie
in its own folder plays from its poster, and a TV show (Season folders, or episodes named like
S01E02) stays together as one show. Things that came from a folder have a 📂 mark. They can be arranged like anything else: ↑ Move up and ↓ Move down (the order is kept, and new files go at the end), F6 Move to… a submenu, or F8 Take out. Taking one out
with F8 keeps it out from now on; **Bring back N taken out** under the menu returns them. Putting
something into another menu takes it out of this one. To stop filling from a folder, tick its
"Fills from" row and press F8.
Menus are kept in `menus.json` in the server's data folder.

**Playlists (Watch).** Press + beside any video, or "Add all to a playlist" in a folder, to put
videos in the order you want, for a marathon say. Open them from Watch › Playlists: ↑ ↓ change the
order, ✕ takes one out, ▶ Play goes through them in order (with Autoplay next on, each starts by
itself).

- **Your playlists** are private until you share one. "Share…" can show it in a room, where people
  can play it or "Save a copy" to change their own; only you (or a moderator) change, unshare or
  delete it.
- **Watch party lists:** "Share…" › "Make it a watch party list" in a room lets everyone there add to
  it and reorder it. A room can have as many as you like. **🎉 Play together** starts watching
  together in that room and plays the list in order for everyone; while you watch, ☰ Playlist under
  the video shows it.
- Lists shared with you are under "Shared with you".

**What each kind reads:**

- **Videos:** mp4, m4v, mov, webm, mkv, avi, and (through ffmpeg) ts, m2ts, wmv, mpg, flv, 3gp, vob, rmvb. Subtitles: `.srt` or `.vtt` files next to the video, and
  subtitles inside MKV files. Videos with several languages get a language picker, and start in
  the language set in **Settings › Videos › Sound language** (this device's language unless you change
  it). Tracks without a language tag are recognised by their name, such as "English 5.1".
- **Music:** mp3, m4a, aac, ogg, opus, flac, wav.
- **Comics:** cbz, cbr, pdf. CBR needs an unpacker: on Linux `sudo apt install libarchive-tools unrar`;
  on Windows install [7-Zip](https://www.7-zip.org) (or WinRAR).
- **Ebooks:** epub, pdf, txt.

**Uploads.** Switch on "People with upload rights may add files here" on a folder, then give someone
upload rights to it in Admin › People. Admins can always upload. (On Linux, see the upload note in
[Letting the server read your media](#letting-the-server-read-your-media).)

### Which videos need ffmpeg

| Video | Without ffmpeg | With ffmpeg |
|---|---|---|
| MP4 / M4V / MOV with H.264 video and AAC or MP3 sound | plays | plays |
| WebM (VP8, VP9, AV1) | plays | plays |
| MKV with H.264 or HEVC video | doesn't play | plays (repackaged as it streams; light on the server) |
| Dolby (AC3, E-AC3) or DTS sound | no sound or doesn't play | plays (only the sound is converted; light) |
| AVI, DivX/Xvid, MPEG-2, WMV and other old formats | doesn't play | plays (fully converted; heavy on the server's processor) |
| Pictures of shows and episodes, previews on the bar | letter tiles only | yes |

To avoid converting on the fly, store videos as MP4 with H.264 video and AAC sound. You can convert a
file once with, for example:
`ffmpeg -i "Old movie.avi" -c:v libx264 -crf 20 -c:a aac -b:a 192k "Old movie.mp4"`

### Server files and Terminal (for admins)

Two optional tools for whoever runs the server. Both start **switched off**; an admin turns them on in
**Admin › Features**, and only the server's admins can use them (managers get a smaller Server files:
looking around, moving things to the other side, and making folders). On a PC, **⧉ Pop out** opens
Server files, the Terminal or Organize menus in a window of its own.

- **Server files** (the folder button at the top) is a two-pane file manager for folders on the
  server, made for tidying media: rename in place (F2, or ✎; Enter saves and Tab moves on to the next
  file; a deleted extension is put back), **Batch rename** a whole season at once with a live preview (patterns like
  `{show} S{s:2}E{e:2}`, find and replace, tidying away tags like 1080p WEB-DL; extensions always stay), **Fix extensions** (looks inside files whose extension is missing and puts the right one back, with a preview), Undo rename, copy and
  move between the two sides, upload, download, new folder and delete. On a phone it shows one side at
  a time.
  - **Deleted by mistake?** Deleting moves things to the **🗑 Trash** (button at the top of Server
    files). From there, **↶ Put back** returns them to the folder they came from (if something new
    has that name, the old one comes back as "name (restored)"). Things stay in the Trash for 30 days,
    then go for good. They still take up space until then: **Empty the Trash** frees it at once. The
    Trash lives in a hidden `.sollight-trash` folder at the top of each server folder, on the same
    drive, so deleting even a big folder is instant. Only admins see the Trash. Pick which folders it may open in **Admin › Server files**; nothing outside them can be
  reached. The server can only change what its own account may:
  - Linux: the server runs as its own `sollight` account in a sandbox where everything is read only
    except its data folder, so at first Server files can look but not change anything (it says so,
    with a 🔒 note and the command). To let it change a folder, run once on the server:
    `sudo sollight --allow-write "/srv/media"` (several folders can follow, each in quotes). That gives
    the `sollight` account write access, adds the folder to the service's allowed list, and restarts
    the server. (`--service` and `--account` change the service and account names if yours differ.)
    Any folder on the server can be added in Admin › Server files, not only media folders.
  - Windows: started with "Run at startup", the server runs as Windows' SYSTEM account and can
    change folders on the PC's own drives. It can't see mapped network drives (like Z:).
- **🗜 Make smaller / convert…** (admins, and anyone for their own PC's folders): pick videos and it
  saves them again in a format that takes less space. **H.265** (recommended) is usually a third to
  half smaller than H.264 and looks the same; **AV1** is smaller still but needs a newer graphics card
  to make (NVIDIA 40 series, Intel Arc, AMD 7000) and newer devices to play; **H.264** plays on
  everything but takes the most space (use it for a device that can't play the others). Each video
  is checked first to show how much it would save; nothing is made until you press **Start**. The
  work can run on the server (it carries on with the app closed) or, in the Windows app, on your PC,
  which uses its graphics card when it can and is much faster; it reads the video from the server and
  sends the new copy back. The new copy is saved beside the original as "Name (smaller).mkv", checked
  (it plays through, same length, same sound and subtitle tracks) and thrown away if it isn't clearly
  smaller. The original stays until you choose **Use the new one**, **Keep both** or **Throw the new
  one away**. Sound, subtitles and chapters are copied unchanged; HDR videos are left alone. It needs
  ffmpeg: the Windows app offers to download it (free, GPL licence, about 200 MB from GitHub); on a
  Linux server, `sudo apt install ffmpeg`.
- **Stopping a copy, move or upload:** the bar along the bottom has **■ Stop**. What was already
  finished stays where it went (for a move, those originals are gone, as they would be after a move);
  the file being copied is thrown away, the rest aren't touched, and anything you were replacing is
  kept. Afterwards it says how many were done.
- **This PC's folders** (Windows app): in Server files, **💻 This PC's folders…** adds folders from
  the PC you're sitting at. They show beside the server's folders (marked 💻), only for you and only
  on that PC, so either side can be this PC or the server, or this PC on both sides. You can rename,
  move, copy and delete in them, and **F5 Copy** / **F6 Move** between this PC and the server (the app
  sends the files straight to the server, so big videos are fine). Deleting on a Windows PC puts things
  in the Windows **Recycle Bin**, where you can restore them as usual. (On a drive without a Recycle
  Bin, Windows asks first before deleting for good.) The Linux app uses its own 🗑 Trash, like the
  server's.
  Folders Windows protects (the top of C:, Program Files, Windows) show 🔒 read only. Your own folders
  further in and other drives can be changed. To change protected folders too, press **🛡 Open as
  administrator** on the lock bar: Windows asks you to allow it, and Sol Light opens again with
  administrator rights until it closes. A few folders stay locked even then, because Windows keeps them
  for itself. While it runs as administrator, Windows won't let you drag files in from Explorer.
- **Terminal** (the `>_` button) opens an SSH session to the server's machine (or another machine it
  can reach) inside the app, with tabs, colour themes and a key row for phones. The machine needs an
  SSH server: on Ubuntu `sudo apt install openssh-server`; on Windows, Settings › System › Optional
  features › OpenSSH Server. Leave Machine empty for the server's own machine. The password is typed
  each time and never saved. The first time a new machine is used, you're shown its key fingerprint to
  confirm. Paste with **Ctrl+V** (or Ctrl+Shift+V / Shift+Insert) or a **right click**; a right click
  with text selected copies it instead, and Ctrl+C copies when text is selected. On a phone,
  press and hold the terminal (or **Paste**) to paste, and **Copy** shows the text so you can pick
  what to copy. Programs that use the mouse (htop, tmux) need Shift held while you drag to select. The server then refuses to connect if that key ever changes (if you reinstall that machine,
  delete `known_hosts.json` from the data folder).

## 8. Letting people reach the server

### At home (both editions)

People on the same Wi-Fi use `http://<server's address>:47901`. Give the server a fixed address in your
router's settings ("DHCP reservation") so it doesn't change.

### Away from home with Sol Light Locked: Tailscale

Locked only answers on the home network and Tailscale. Tailscale is free for personal use and needs no
router changes.

1. Install Tailscale on the server and sign in: [tailscale.com/download](https://tailscale.com/download).
2. Give Sol Light an https address on your tailnet:
   - Linux: `sudo tailscale serve --bg 47901`
   - Windows: in Terminal (Admin), `tailscale serve --bg 47901`

   It prints an address like `https://myserver.tail1234.ts.net`.
3. Everyone who uses the server installs Tailscale and joins your tailnet (invite them from the
   Tailscale admin console, or share the server machine with them).
4. In the Sol Light app they type that `https://….ts.net` address.

In a plain web browser (rather than the apps), Locked needs an https address like the Tailscale one.

### From the internet with Sol Light (open)

1. **Get a domain name** that points at your home's internet address: a paid domain, or a free dynamic
   DNS name such as [DuckDNS](https://www.duckdns.org).
2. **Forward ports on your router** to the server's home address: TCP **80** and **443**, and TCP and
   UDP **3479** (helps voice and video calls get through).
3. **Start the server with your domain:** add `--domain your.domain` (in the `.bat` file, or in the
   `.service` file in place of `chat.example.com`). The free HTTPS certificate is fetched and renewed
   by itself. On Windows nothing else may use ports 80 and 443 (such as IIS).
4. Everyone types `https://your.domain` in the app.

Some internet providers block ports 80 or 443, or put homes behind a shared address ("CGNAT"). If the
certificate never arrives, ask your provider, or use Locked with Tailscale.

## 9. Inviting people

- Admin › **Invites** › make an invite code, and send it with the server's address.
- They install an app (or use a browser), type the address, and make an account with the code.
- **Sol Light (open):** start a room and add people from the room's settings.
  **Locked:** start a room and give people its phrase in person or by text.
- Roles: **member**, **moderator** (can switch members off, make invites and read feedback),
  **manager** (looks after the media: moves files and makes folders in Server files, chooses cover
  and library pictures, arranges the Watch menus; can't rename, delete, copy or upload files, and has
  none of the other admin pages) and **admin** (everything). Change them in Admin › People.

---

## 10. How to update

Your accounts, rooms, messages, journals and settings are kept through every update: they live in the
data folder, not in the program files. When a new release is out, the server tells the admin, and the
apps show a note.

**Update the server first, then the apps.**

### One-click updates in the apps (from 1.0.1)

When the note says a new version is out, press **Update now**:

- **Windows and Linux app:** Sol Light downloads the new version and checks that it's genuine: the
  release's list of programs must be signed with the project's update key, and the file must match
  that list. Press **Install now**, and Sol Light closes, swaps itself for the new version and opens
  again. The old version is kept beside it as `SolLight.exe.old` (Linux: `sollight.old`); if the new one
  doesn't open within 90 seconds, the old one is put back and opened instead. This needs Sol Light to
  be in a folder it may change (your own folder, not Program Files); otherwise use the release page.
- **Android app:** the new app is downloaded, then Android asks you to install it. The first time,
  Android asks you to allow Sol Light to install apps. Android only installs it over Sol Light if it's
  signed with the same key, so your data stays.

The server is still updated by hand, as below. Anyone making their own copy of Sol Light signs their
releases with their own key (`go run ./tools/signrelease -newkey update.key`, then put its public key in
`update.go`); without one, the apps only offer the release page.

### Updating a Windows server

1. Close the server's black window. If it runs at startup, stop it instead: in Terminal (Admin),
   `Stop-ScheduledTask -TaskName 'Sol Light Server'`.
2. Replace `SolLightServer.exe` with the new one. Keep the `.bat` files and `ffmpeg.exe` /
   `ffprobe.exe`; replace the `.bat` files only if the release notes say so (and copy over any changes
   you made to them, such as `--domain`).
3. Start it again: double-click the `.bat` file, or `Start-ScheduledTask -TaskName 'Sol Light Server'`
   (or restart the PC).

### Updating a Linux server

```sh
sudo install -m 755 sollight /usr/local/bin/sollight      # sollight-arm64 on ARM
sudo systemctl restart sollight
```

If the release notes say the `.service` file changed, copy it again as in
[Linux server](#linux-server) (put your domain back in), then
`sudo systemctl daemon-reload && sudo systemctl restart sollight`.

### Updating the Windows app

1. Quit Sol Light: **⏻ Close Sol Light** at the top of Settings. (Just closing the window isn't
   enough if "Open Sol Light when you sign in" is on, because it keeps running in the background.)
2. Replace `SolLight.exe` with the new one (same place, same name, so shortcuts and "start with
   Windows" keep working).
3. Start it again.

### Updating the Linux app

Unpack the new `SolLight-linux.tar.gz` and run `./install-linux-app.sh` again. Quit Sol Light first.

### Updating the Android app

Open the new `SolLight.apk` and choose **Update** (or Install). Don't uninstall the old one first:
updating keeps you signed in and keeps your journal key, while uninstalling deletes them from the
phone. Updates only install over a copy from the same source, because each release is signed with the
same key.

### Browsers

Nothing to install: reload the page after the server is updated.

---

## 11. Backups, moving the data, a forgotten password

- **Back up** the data folder now and then: `C:\ProgramData\Sol Light Server` (or `… (Open)`) on
  Windows, `/var/lib/sollight` on Linux. Stop the server first for a clean copy. Media folders aren't
  in it.
- **Back up a single room** from the app: the save button at the top › Save backup. You're asked where
  to save it, so it can go on another drive. "Load a backup into this room" brings it back.
- **Move the data to another drive:** Admin › Server › **Where the server keeps its data**. Pick an
  empty folder, press **Move the data here**, and restart the server. It copies everything as it
  starts and leaves the old folder as a backup you can delete. (If the server is started with
  `--data`, change that option instead.)
- **Forgotten password:** stop the server, then run
  - Linux: `sudo -u sollight sollight --server --data /var/lib/sollight --reset-password NAME --password NEWPASSWORD`
  - Windows (Terminal (Admin) in the server's folder):
    `.\SolLightServer.exe --server --reset-password NAME --password NEWPASSWORD`

    (add `--edition open` for the open edition's data)

  and start the server again. An admin can also reset anyone's password in Admin › People.

### Keeping a server safe

- Keep **Registration** on "By invite code" (the default) unless you really want anyone to join.
- Give **admin** only to people you'd hand the server's keys to. Admins can use Server files and the
  Terminal when they're switched on, and those reach the server's own files.
- Leave **Server files** and **Terminal** off (Admin › Features) unless you use them.
- On the open edition, use `--domain` so everything goes over HTTPS. Don't forward port 47901 on
  your router: it's plain, unencrypted HTTP.
- Sol Light Locked only answers the home network and Tailscale. Don't put it behind Tailscale Funnel
  or any reverse proxy that faces the internet, because then every visitor looks like they're at
  home. (`tailscale serve` is fine: it only answers your own tailnet.)
- Changing your password signs out your other devices. A device that hasn't been used for four
  months has to sign in again.
- Update when the app says there's a new version: fixes come that way.

## 12. Ports at a glance

| Port | What for | Open it on |
|---|---|---|
| 47901 TCP | The server (Locked, and Open without a domain) | Server firewall (home network) |
| 80 and 443 TCP | Sol Light (open) with `--domain` | Server firewall and router |
| 3479 TCP and UDP | Call relay, so voice and video calls get through | Server firewall (and router for open) |

Change them with `--listen 0.0.0.0:PORT` and `--turn-port PORT` if something else already uses them.

## 13. Troubleshooting

**Reporting a bug.** Settings › Help and updates › 🐞 Report a bug (or Ctrl+Shift+B on a PC). When
the app hits an error it also offers "Something went wrong. Report it?"; it never sends anything by
itself. Before sending you see everything: a screenshot of the Sol Light window only (chat messages
blurred unless you choose to show them; drag over anything else to black it out), the last lines of
the log with passwords, keys and tokens already taken out, and details like the app version, system,
server and which tab was open. Each part can be left out. Reports go only to your own server, to its
`bugs` folder in the data folder, and only admins can read them in Admin › Bug reports, where each one
can be marked New, Looking, Fixed or Won't fix. Fixed reports delete themselves after 30 days.

- **Windows Defender deletes or blocks `SolLight.exe` or `SolLightServer.exe`:** a false alarm. New
  programs without a paid signing certificate that start other programs (Sol Light starts Edge and
  ffmpeg) are sometimes flagged until Microsoft has seen enough copies.
  1. Windows Security › Virus & threat protection › **Protection history**, open the entry, and choose
     **Actions › Restore** (or **Allow on device**).
  2. To stop it happening again: Virus & threat protection › Manage settings › Exclusions › Add an
     exclusion › Folder, and pick the Sol Light folder.
  3. Report it at [microsoft.com/wdsi/filesubmission](https://www.microsoft.com/en-us/wdsi/filesubmission)
     ("Incorrectly detected as malware"), which clears it for everyone.

  Only do this with copies from this project's GitHub releases, or built yourself from the source.
- **The app can't reach the server:** it shows a status page instead of a blank screen, with each
  address it tried and what happened, and keeps trying every 20 seconds by itself. "Open what's saved
  here" opens what this device already has; "Change the server's address" fixes a typo. Then check the server window or `systemctl status sollight`, the
  address (with `http://` and `:47901` at home), and the firewall.
- **"Sol Light Locked only answers on the home network and Tailscale":** you're coming from the
  internet. Use Tailscale or the open edition (section 8).
- **A media folder is missing or says the server can't open it:** the folder moved, a USB drive isn't
  plugged in, (Linux) the `sollight` user can't read it, or (Windows at startup) it's a mapped network
  drive.
- **A video won't play, or shows letter tiles instead of pictures:** install ffmpeg.
- **CBR comics won't open:** install the unpacker (section 7).
- **Calls connect but there's no sound or picture between different networks:** open port 3479.
- **Android warns the app was built for an older Android, or Play Protect asks about it:** choose to
  install anyway. It's flagged because it isn't from the Play Store.
- **Music stops in the night or a song won't start (Android):** Sol Light keeps the phone awake
  while a song loads, and if one hasn't started after 20 seconds (or stops moving) it fetches the
  whole file and carries on. If it still stops with the screen off, the phone is putting Sol Light to
  sleep: Settings › Apps › Sol Light › Battery › **Unrestricted** (Samsung: also take it off
  "Sleeping apps" in Battery › Background usage limits).
- **Where are the server's messages?** The black window on Windows; `journalctl -u sollight -f` on Linux.
