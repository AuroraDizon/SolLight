# Security

Sol Light runs on people's own computers and holds their chats, so security problems matter a lot.

## Reporting a problem

Please **don't open a public issue** for a security problem. Instead, use GitHub's private
reporting: the **Security** tab of this repository › **Report a vulnerability**. Say what you
found, how to make it happen, and which build (Settings › Help and updates shows it).

You'll get an answer as soon as possible. This is a small volunteer project, so please allow a few
days. Once a fix is released, you're welcome to write about what you found, and you'll be thanked in
the release notes unless you'd rather not be.

## Supported versions

Only the newest release gets fixes. The app tells you when there's a new one.

## How Sol Light protects things

- **Passwords** are stored as salted PBKDF2-SHA256 hashes (210,000 rounds). Five wrong tries from one
  address means a ten-minute pause.
- **The first account** becomes the admin. Making it needs a setup code that the server prints when it
  starts with no accounts: in Sol Light Locked from any device but the server computer itself, and in
  Sol Light from outside the server's home network.
- **Sol Light Locked** encrypts rooms end to end, and only answers the home network and Tailscale.
  **Journals** are end-to-end encrypted in both editions.
- **The open edition** gets HTTPS certificates from Let's Encrypt automatically with `--domain`.
- **Server files and the Terminal** are for admins only and are off until an admin turns them on.
  Server files only reaches the folders an admin adds.
- **The Windows and Linux apps** answer only on this computer (127.0.0.1), and only to their own
  window: other web pages, including other programs' pages on the same computer, are refused.
- **Links and pictures** from messages, profiles and other servers can't run code in the app.

See "Keeping a server safe" in [docs/GUIDE.md](docs/GUIDE.md) for what server owners can do.
