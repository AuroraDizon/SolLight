@echo off
rem Sol Light Locked: end-to-end encrypted. Answers on your home network and Tailscale only.
rem The first time, Windows asks whether to let it through the firewall: allow Private networks.
rem Then open http://localhost:47901 in a browser on this PC and make the first account (the admin).
rem Add media folders in the app: Admin (shield button) ^> Media folders.
"%~dp0SolLightServer.exe" --server --edition locked --listen 0.0.0.0:47901
pause
