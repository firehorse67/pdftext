<#
.SYNOPSIS
  Sets up PDFtext on Windows.

.DESCRIPTION
  1. Adds a Startup entry that runs the local server (http://127.0.0.1:4173) hidden at login,
     and starts it now.
  2. Opens PDF Tools and PDF Viewer in Chrome (or Edge) so you can install each as an app
     with the Install icon in the address bar. Installing creates the Start menu entries.
  3. Waits for those installs and adds desktop shortcuts for both apps.

  Run from the PDFtext folder after `npm install` and `npm run build`:
    powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1

  Works in Windows PowerShell 5.1 and PowerShell 7.

.PARAMETER NoAutostart
  Don't add the Startup entry (start the server yourself with `npm run preview`).
#>
param([switch]$NoAutostart)

$ErrorActionPreference = 'Stop'
$AppDir = Split-Path -Parent $PSScriptRoot
$Port = 4173
$BaseUrl = "http://127.0.0.1:$Port"
$AppNames = @('PDFtext', 'PDF Viewer') # names from public/manifest*.webmanifest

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

Write-Host ''
Write-Host 'PDFtext setup' -ForegroundColor Cyan
Write-Host "App folder: $AppDir"

# --- Checks -----------------------------------------------------------------------------------
if (-not (Test-Path (Join-Path $AppDir 'dist\index.html'))) {
  throw 'No build found. In the PDFtext folder run: npm.cmd install   then   npm.cmd run build'
}
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) {
  throw 'npm was not found. Install Node.js (winget install OpenJS.NodeJS.LTS) and open a new PowerShell window.'
}
$browser = Find-Browser
if (-not $browser) {
  throw 'Chrome or Edge was not found. Install Google Chrome and run this script again.'
}

# --- 1. Local server: hidden launcher, Startup entry, start now --------------------------------
$dataDir = Join-Path $env:LOCALAPPDATA 'PDFtext'
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
$launcher = Join-Path $dataDir 'start-server.vbs'

# wscript runs this with no visible window (style 0).
$serverCommand = 'cmd /c cd /d "{0}" && "{1}" run preview -- --host 127.0.0.1 --port {2} --strictPort' -f `
  $AppDir, $npm.Source, $Port
$vbs = @(
  "' Starts the PDFtext local server without a window. Created by scripts\install-windows.ps1.",
  ('CreateObject("WScript.Shell").Run "{0}", 0, False' -f $serverCommand.Replace('"', '""'))
)
Set-Content -Path $launcher -Value $vbs -Encoding Unicode
Write-Host "Server launcher: $launcher"

$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'
$shell = New-Object -ComObject WScript.Shell

if (-not $NoAutostart) {
  $startupLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'PDFtext server.lnk'
  $link = $shell.CreateShortcut($startupLink)
  $link.TargetPath = $wscript
  $link.Arguments = '"{0}"' -f $launcher
  $link.WorkingDirectory = $AppDir
  $link.Description = 'Starts the local PDFtext server at login'
  $link.Save()
  Write-Host "Startup entry:   $startupLink"
}

if (Test-Server) {
  Write-Host "Server already running at $BaseUrl" -ForegroundColor Green
} else {
  Write-Host 'Starting the server...'
  Start-Process -FilePath $wscript -ArgumentList ('"{0}"' -f $launcher)
  $deadline = (Get-Date).AddSeconds(45)
  while (-not (Test-Server)) {
    if ((Get-Date) -gt $deadline) {
      throw "The server didn't start. Try it in this window to see the error: npm.cmd run preview -- --host 127.0.0.1 --port $Port --strictPort"
    }
    Start-Sleep -Milliseconds 500
  }
  Write-Host "Server running at $BaseUrl" -ForegroundColor Green
}

# --- 2. Open both apps for installing -----------------------------------------------------------
Write-Host ''
Write-Host 'Opening PDF Tools and PDF Viewer in your browser.' -ForegroundColor Cyan
Write-Host 'In EACH tab, click the Install icon at the right of the address bar (or menu > Cast, save and share > Install page as app), then Install.'
Start-Process -FilePath $browser -ArgumentList "$BaseUrl/"
Start-Sleep -Seconds 2
Start-Process -FilePath $browser -ArgumentList "$BaseUrl/pdf-notes"

# --- 3. Desktop shortcuts once the apps are installed --------------------------------------------
$programs = [Environment]::GetFolderPath('Programs')
$desktop = [Environment]::GetFolderPath('Desktop')
$pending = New-Object System.Collections.ArrayList
$AppNames | ForEach-Object { [void]$pending.Add($_) }

Write-Host ''
Write-Host 'Waiting for the installs (up to 10 minutes; press Ctrl+C to stop waiting)...'
$deadline = (Get-Date).AddMinutes(10)
while ($pending.Count -gt 0 -and (Get-Date) -lt $deadline) {
  foreach ($name in @($pending)) {
    $startMenuLink = Get-ChildItem -Path $programs -Filter "$name.lnk" -Recurse -ErrorAction SilentlyContinue |
      Select-Object -First 1
    if ($startMenuLink) {
      $desktopLink = Join-Path $desktop "$name.lnk"
      if (-not (Test-Path $desktopLink)) {
        Copy-Item -Path $startMenuLink.FullName -Destination $desktopLink
        Write-Host "Installed '$name': Start menu entry found, desktop shortcut added." -ForegroundColor Green
      } else {
        Write-Host "Installed '$name': Start menu entry and desktop shortcut present." -ForegroundColor Green
      }
      [void]$pending.Remove($name)
    }
  }
  if ($pending.Count -gt 0) { Start-Sleep -Seconds 2 }
}

if ($pending.Count -gt 0) {
  Write-Host ''
  Write-Host ("Not installed yet: {0}. Install them from the browser, then run this script again to add the desktop shortcuts." -f ($pending -join ', ')) -ForegroundColor Yellow
}

# --- 4. Default PDF app ----------------------------------------------------------------------------
Write-Host ''
Write-Host 'Last step (Windows only lets you do this yourself):' -ForegroundColor Cyan
Write-Host 'Default apps > search ".pdf" > choose "PDF Viewer". Opening Settings now.'
Start-Process 'ms-settings:defaultapps'
Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
