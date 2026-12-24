@echo off
rem Sol Light (the easy edition). As it comes, this runs it for your home network:
rem open http://localhost:47901 on this PC, or http://<this PC's address>:47901 from others at home.
rem The first time, Windows asks whether to let it through the firewall: allow Private networks.
rem
rem To put it on the internet with automatic https:
rem   1. Point your domain name at your home internet address.
rem   2. On your router, forward ports 80 and 443 (TCP) and 3479 (TCP and UDP) to this PC.
rem   3. Add  --domain your.domain.com  to the end of the line below (your real domain).
rem Media folders are added in the app: Admin (shield button) ^> Media folders.
"%~dp0SolLightServer.exe" --server --edition open --listen 0.0.0.0:47901
pause
