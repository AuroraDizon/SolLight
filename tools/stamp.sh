#!/bin/sh
# Marks this build with the date and time (US Central), in the app and in the server, so Settings ›
# Help and updates can say which build is installed. Run before building.
cd "$(dirname "$0")/.." || exit 1
B=$(TZ=America/Chicago date +"%Y-%m-%d %H:%M")
sed -i "s/^const APP_BUILD = \"[^\"]*\";/const APP_BUILD = \"$B\";/" web/server.js
sed -i "s/^const appBuild = \"[^\"]*\"/const appBuild = \"$B\"/" accounts.go
echo "build $B"
