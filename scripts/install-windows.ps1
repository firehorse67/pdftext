<#
.SYNOPSIS
  Sets up or updates PDFtext on Windows.

.DESCRIPTION
  Setup (default):
  1. Adds a Startup entry that runs the local server (http://127.0.0.1:4173) hidden at login,
     and starts it now.
  2. Adds an "Update PDFtext" Start menu shortcut (runs this script with -Update).
  3. Opens PDF Viewer, then PDF Tools, in Chrome (or Edge), if not yet installed, so you can
     install each as an app with the Install icon in the address bar. PDF Viewer is opened
     from http://localhost:4173 and PDF Tools from http://127.0.0.1:4173: as separate origins
     they are separate apps (otherwise PDF Tools' scope "/" swallows the Viewer's "/pdf-notes"
     and Chrome offers "Open in PDFtext" instead of installing it). Installing creates the
     Start menu entries.
  4. Adds desktop shortcuts for both apps.

  Update (-Update): stops the server, pulls the latest code, reinstalls dependencies exactly
  as locked (npm ci), rebuilds, and starts the server again.

  Run from the PDFtext folder after `npm install` and `npm run build`:
    powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1
    powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -Update

  Works in Windows PowerShell 5.1 and PowerShell 7.

.PARAMETER Update
  Update an existing install instead of setting it up.

.PARAMETER NoAutostart
  Setup only: don't add the Startup entry (start the server yourself with `npm run preview`).
#>
param(
  [switch]$Update,
  [switch]$NoAutostart
)

$ErrorActionPreference = 'Stop'
$AppDir = Split-Path -Parent $PSScriptRoot
$ScriptPath = Join-Path $PSScriptRoot 'install-windows.ps1'
$Port = 4173
$BaseUrl = "http://127.0.0.1:$Port"
# PDF Viewer is installed from a different origin (same server) so its scope doesn't sit
# inside PDFtext's. Its notes are stored in the PDF itself, so nothing depends on the origin.
$ViewerBaseUrl = "http://localhost:$Port"
$AppNames = @('PDFtext', 'PDF Viewer') # names from public/manifest*.webmanifest
$DataDir = Join-Path $env:LOCALAPPDATA 'PDFtext'
$Launcher = Join-Path $DataDir 'start-server.vbs'
$Wscript = Join-Path $env:WINDIR 'System32\wscript.exe'
$Programs = [Environment]::GetFolderPath('Programs')

function Test-Server {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $client.Connect('127.0.0.1', $Port)
    $client.Close()
    return $true
  } catch {
    return $false
  }
}

function Find-Browser {
  $roots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) | Where-Object { $_ }
  foreach ($relative in @('Google\Chrome\Application\chrome.exe', 'Microsoft\Edge\Application\msedge.exe')) {
    foreach ($root in $roots) {
      $path = Join-Path $root $relative
      if (Test-Path $path) { return $path }
    }
  }
  return $null
}

function Find-AppShortcut([string]$name) {
  Get-ChildItem -Path $Programs -Filter "$name.lnk" -Recurse -ErrorAction SilentlyContinue |
    Select-Object -First 1
}

function Get-Npm {
  $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
  if (-not $npm) {
    throw 'npm was not found. Install Node.js (winget install OpenJS.NodeJS.LTS) and open a new PowerShell window.'
  }
  return $npm.Source
}

# Writes the hidden server launcher (wscript runs it with no window, style 0).
function Write-Launcher([string]$npmPath) {
  New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
  $serverCommand = 'cmd /c cd /d "{0}" && "{1}" run preview -- --host 127.0.0.1 --port {2} --strictPort' -f `
    $AppDir, $npmPath, $Port
  $vbs = @(
    "' Starts the PDFtext local server without a window. Created by scripts\install-windows.ps1.",
    ('CreateObject("WScript.Shell").Run "{0}", 0, False' -f $serverCommand.Replace('"', '""'))
  )
  Set-Content -Path $Launcher -Value $vbs -Encoding Unicode
}

function Start-Server {
  if (Test-Server) {
    Write-Host "Server running at $BaseUrl" -ForegroundColor Green
    return
  }
  Write-Host 'Starting the server...'
  Start-Process -FilePath $Wscript -ArgumentList ('"{0}"' -f $Launcher)
  $deadline = (Get-Date).AddSeconds(45)
  while (-not (Test-Server)) {
    if ((Get-Date) -gt $deadline) {
      throw "The server didn't start. Run it in this window to see the error: npm.cmd run preview -- --host 127.0.0.1 --port $Port --strictPort"
    }
    Start-Sleep -Milliseconds 500
  }
  Write-Host "Server running at $BaseUrl" -ForegroundColor Green
}

# Stops whatever is serving port 4173 (the whole process tree), so files it has loaded aren't locked.
function Stop-Server {
  $listeners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  foreach ($processId in ($listeners | Select-Object -ExpandProperty OwningProcess -Unique)) {
    Write-Host "Stopping the server (process $processId)..."
    & taskkill.exe /PID $processId /T /F | Out-Null
  }
  $deadline = (Get-Date).AddSeconds(15)
  while ((Test-Server) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 300 }
}

# True if a git object exists. Uses cmd for the stderr redirect, which Windows PowerShell 5.1
# would otherwise turn into a terminating error.
function Test-GitObject([string]$spec) {
  & cmd.exe /c "git cat-file -e ""$spec"" 2>nul"
  return ($LASTEXITCODE -eq 0)
}

function Invoke-Checked([string]$what, [scriptblock]$command) {
  Write-Host ''
  Write-Host "> $what" -ForegroundColor Cyan
  & $command
  if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)." }
}

# --- Update -----------------------------------------------------------------------------------------
function Invoke-Update {
  Write-Host ''
  Write-Host 'Updating PDFtext' -ForegroundColor Cyan
  Write-Host "App folder: $AppDir"
  $npm = Get-Npm
  if (-not (Get-Command git.exe -ErrorAction SilentlyContinue)) {
    throw 'git was not found. Install it (winget install Git.Git) and open a new PowerShell window.'
  }
  Set-Location $AppDir

  # This script may have been copied in by hand before it was in the repo; if the repo now has
  # it, remove the untracked copy so the pull can bring in the tracked one. (PowerShell has
  # already read the whole script, so deleting the file doesn't affect this run.)
  Invoke-Checked 'git fetch' { & git fetch --quiet }
  $tracked = & git ls-files -- 'scripts/install-windows.ps1'
  if (-not $tracked -and (Test-GitObject '@{u}:scripts/install-windows.ps1')) {
    Remove-Item -LiteralPath $ScriptPath
  }

  # npm install can rewrite package-lock.json on Windows; restore it so it doesn't block the pull.
  $changed = @(& git status --porcelain --untracked-files=no | ForEach-Object { $_.Substring(3) })
  if ($changed -contains 'package-lock.json') {
    & git checkout -- package-lock.json
    $changed = @($changed | Where-Object { $_ -ne 'package-lock.json' })
  }
  if ($changed.Count -gt 0) {
    throw ("These files have local changes, so the update stopped to avoid losing them: {0}" -f ($changed -join ', '))
  }

  $before = (& git rev-parse HEAD).Trim()
  Invoke-Checked 'git pull' { & git pull --ff-only }
  $after = (& git rev-parse HEAD).Trim()
  if ($before -eq $after -and (Test-Path (Join-Path $AppDir 'dist\index.html'))) {
    Write-Host ''
    Write-Host 'Already up to date.' -ForegroundColor Green
    Start-Server
    return
  }
  & git log --oneline "$before..$after"

  Stop-Server
  Invoke-Checked 'npm ci (install dependencies)' { & $npm ci --no-audit --no-fund }
  Invoke-Checked 'npm run build' { & $npm run build }
  Write-Launcher $npm
  Start-Server
  Write-Host ''
  Write-Host 'Update complete. Close and reopen PDF Tools and PDF Viewer (Ctrl+Shift+R if a window still shows the old version).' -ForegroundColor Green
}

if ($Update) {
  try {
    Invoke-Update
  } catch {
    Write-Host ''
    Write-Host "Update failed: $($_.Exception.Message)" -ForegroundColor Red
    # If the server was stopped, bring the previous build back up where possible.
    if (-not (Test-Server) -and (Test-Path (Join-Path $AppDir 'dist\index.html')) -and (Test-Path $Launcher)) {
      try { Start-Server } catch { Write-Host $_.Exception.Message -ForegroundColor Red }
    }
  }
  Write-Host ''
  Read-Host 'Press Enter to close'
  return
}

# --- Setup ------------------------------------------------------------------------------------------
Write-Host ''
Write-Host 'PDFtext setup' -ForegroundColor Cyan
Write-Host "App folder: $AppDir"

if (-not (Test-Path (Join-Path $AppDir 'dist\index.html'))) {
  throw 'No build found. In the PDFtext folder run: npm.cmd install   then   npm.cmd run build'
}
$npm = Get-Npm
$browser = Find-Browser
if (-not $browser) {
  throw 'Chrome or Edge was not found. Install Google Chrome and run this script again.'
}

# 1. Local server: hidden launcher, Startup entry, start now
Write-Launcher $npm
Write-Host "Server launcher: $Launcher"
$shell = New-Object -ComObject WScript.Shell
if (-not $NoAutostart) {
  $startupLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'PDFtext server.lnk'
  $link = $shell.CreateShortcut($startupLink)
  $link.TargetPath = $Wscript
  $link.Arguments = '"{0}"' -f $Launcher
  $link.WorkingDirectory = $AppDir
  $link.Description = 'Starts the local PDFtext server at login'
  $link.Save()
  Write-Host "Startup entry:   $startupLink"
}
Start-Server

# 2. "Update PDFtext" Start menu shortcut
$updateLink = Join-Path $Programs 'Update PDFtext.lnk'
$link = $shell.CreateShortcut($updateLink)
$link.TargetPath = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$link.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -Update' -f $ScriptPath
$link.WorkingDirectory = $AppDir
$link.Description = 'Pull the latest PDFtext, rebuild it and restart its server'
$link.Save()
Write-Host "Update shortcut: $updateLink"

# 3–4. Install the apps, then add desktop shortcuts.
$desktop = [Environment]::GetFolderPath('Desktop')
$pending = New-Object System.Collections.ArrayList
foreach ($name in @('PDF Viewer', 'PDFtext')) {
  if (-not (Find-AppShortcut $name)) { [void]$pending.Add($name) }
}

# Older builds let Chrome install PDF Viewer under PDFtext's name ("PDFtext (1)").
$misnamed = Find-AppShortcut 'PDFtext (1)'
if ($misnamed -and $pending -contains 'PDF Viewer') {
  Write-Host ''
  Write-Host 'Found "PDFtext (1)": that is PDF Viewer installed under the wrong name. Remove it first:' -ForegroundColor Yellow
  Write-Host 'open chrome://apps, right-click "PDFtext" with the Viewer icon > Remove from Chrome.' -ForegroundColor Yellow
  Read-Host 'Press Enter when it is removed'
}

$appUrls = @{ 'PDF Viewer' = "$ViewerBaseUrl/pdf-notes"; 'PDFtext' = "$BaseUrl/" }
foreach ($name in @($pending)) {
  Write-Host ''
  Write-Host "Opening $name in your browser: click the Install icon at the right of the address bar" -ForegroundColor Cyan
  Write-Host '(or menu > Cast, save and share > Install page as app), then Install.'
  Start-Process -FilePath $browser -ArgumentList $appUrls[$name]
  Write-Host "Waiting for $name to be installed (up to 10 minutes; Ctrl+C to stop)..."
  $deadline = (Get-Date).AddMinutes(10)
  while (-not (Find-AppShortcut $name) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
  if (-not (Find-AppShortcut $name)) {
    Write-Host "$name wasn't installed. Run this script again when you're ready." -ForegroundColor Yellow
    break
  }
}

$remaining = New-Object System.Collections.ArrayList
foreach ($name in $AppNames) {
  $startMenuLink = Find-AppShortcut $name
  if (-not $startMenuLink) {
    [void]$remaining.Add($name)
    continue
  }
  $desktopLink = Join-Path $desktop "$name.lnk"
  if (-not (Test-Path $desktopLink)) {
    Copy-Item -Path $startMenuLink.FullName -Destination $desktopLink
    Write-Host "'$name': installed; desktop shortcut added." -ForegroundColor Green
  } else {
    Write-Host "'$name': installed; desktop shortcut present." -ForegroundColor Green
  }
}
if ($remaining.Count -gt 0) {
  Write-Host ''
  Write-Host ("Not installed yet: {0}. Run this script again to finish." -f ($remaining -join ', ')) -ForegroundColor Yellow
}

# 5. Default PDF app (only when PDF Viewer was just installed)
if ($pending -contains 'PDF Viewer' -and $remaining -notcontains 'PDF Viewer') {
  Write-Host ''
  Write-Host 'Last step (Windows only lets you do this yourself):' -ForegroundColor Cyan
  Write-Host 'Default apps > search ".pdf" > choose "PDF Viewer". Opening Settings now.'
  Start-Process 'ms-settings:defaultapps'
}
Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
