# Camilla Studio - collegamento sul desktop.
#
# Crea "Camilla Studio" sul desktop dell'utente, con l'icona dell'app. Il doppio clic avvia
# start-studio-hidden.vbs: se Studio e' spento lo avvia senza finestre e apre il browser,
# se e' gia' acceso apre solo il browser. Serve per riaprire Studio dopo averlo chiuso
# ("Spegni Studio" nella vista Sistema o "Esci" dall'icona vicino all'orologio).
# Non servono permessi di amministratore.
#
# Uso (clic destro > Esegui con PowerShell, oppure da un terminale):
#   powershell -ExecutionPolicy Bypass -File scripts\install-desktop-shortcut.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\install-desktop-shortcut.ps1 -StartMenu
#   powershell -ExecutionPolicy Bypass -File scripts\install-desktop-shortcut.ps1 -Remove
#
# -StartMenu: lo mette anche nel menu Start.
# -Remove:    toglie i collegamenti creati da questo script.
param(
  [switch]$StartMenu,
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'

$script:IsIt = (Get-UICulture).Name -like 'it*'
function T([string]$it, [string]$en) { if ($script:IsIt) { $it } else { $en } }

$root = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $root 'start-studio-hidden.vbs'
$icon = Join-Path $PSScriptRoot 'camilla-studio.ico'

$targets = @(Join-Path ([Environment]::GetFolderPath('Desktop')) 'Camilla Studio.lnk')
if ($StartMenu -or $Remove) {
  $targets += Join-Path ([Environment]::GetFolderPath('Programs')) 'Camilla Studio.lnk'
}

if ($Remove) {
  foreach ($p in $targets) {
    if (Test-Path -LiteralPath $p) {
      Remove-Item -LiteralPath $p -Force
      Write-Host ((T 'Tolto: ' 'Removed: ') + $p)
    }
  }
  return
}

if (-not (Test-Path -LiteralPath $launcher)) { throw (T "Non trovo $launcher" "Cannot find $launcher") }

$shell = New-Object -ComObject WScript.Shell
foreach ($p in $targets) {
  $shortcut = $shell.CreateShortcut($p)
  $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
  $shortcut.Arguments = '"' + $launcher + '"'
  $shortcut.WorkingDirectory = $root
  $shortcut.Description = T 'Apre Camilla Studio (lo avvia se e'' spento)' 'Opens Camilla Studio (starts it if it is not running)'
  if (Test-Path -LiteralPath $icon) { $shortcut.IconLocation = "$icon,0" }
  $shortcut.Save()
  Write-Host ((T 'Collegamento creato: ' 'Shortcut created: ') + $p)
}
Write-Host (T 'Doppio clic per aprire Camilla Studio; se era spento parte da solo.' 'Double-click it to open Camilla Studio; it starts by itself if it was not running.')
if ($Host.Name -eq 'ConsoleHost' -and -not $env:WT_SESSION) { Start-Sleep -Seconds 3 }
