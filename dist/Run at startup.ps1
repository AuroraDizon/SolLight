# Makes the Sol Light server start by itself when Windows starts (before anyone signs in).
# Right-click this file > "Run with PowerShell" as an administrator.
# It runs the same thing as "Start Sol Light Server (Locked).bat". Edit $Args below to change
# the edition (for the open edition use: --server --edition open --listen 0.0.0.0:47901, and add --domain your.domain for the internet).
# It runs as Windows' SYSTEM account, which can't see mapped network drives (like Z:), so keep
# media folders on this PC's own drives. Media folders are added in the app: Admin > Media folders.
$Exe  = Join-Path $PSScriptRoot "SolLightServer.exe"
$Args = '--server --edition locked --listen 0.0.0.0:47901'
$Action  = New-ScheduledTaskAction -Execute $Exe -Argument $Args -WorkingDirectory $PSScriptRoot
$Trigger = New-ScheduledTaskTrigger -AtStartup
$Settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName "Sol Light Server" -Action $Action -Trigger $Trigger -Settings $Settings -User "SYSTEM" -RunLevel Highest -Force
New-NetFirewallRule -DisplayName "Sol Light Server" -Direction Inbound -Protocol TCP -LocalPort 47901,80,443,3479 -Action Allow -Profile Private,Domain -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName "Sol Light call relay" -Direction Inbound -Protocol UDP -LocalPort 3479 -Action Allow -Profile Private,Domain -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName "Sol Light Server"
Write-Host "Done. Close any Sol Light Server window you started with a .bat file first, or the two will clash."; Write-Host " Sol Light Server now starts with Windows. To remove it: Unregister-ScheduledTask -TaskName 'Sol Light Server'"
