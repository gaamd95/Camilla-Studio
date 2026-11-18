# Camilla Studio - attiva l'avvio automatico con Windows.
#
# Crea il collegamento "Camilla Studio" nella cartella Esecuzione automatica dell'utente
# (shell:startup): all'accesso a Windows parte start-studio-hidden.vbs, senza finestre.
# Non servono permessi di amministratore e non tocca il registro.
#
# Uso (clic destro > Esegui con PowerShell, oppure da un terminale):
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -OpenBrowser
#
# -OpenBrowser: all'accesso apre anche il browser su Camilla Studio (di norma no).
# Per toglierlo: scripts\uninstall-autostart.ps1
param(
  [switch]$OpenBrowser
)
$ErrorActionPreference = 'Stop'

# Lingua: italiano se Windows e' in italiano, inglese negli altri casi.
$script:IsIt = (Get-UICulture).Name -like 'it*'
function T([string]$it, [string]$en) { if ($script:IsIt) { $it } else { $en } }

$root = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $root 'start-studio-hidden.vbs'
if (-not (Test-Path -LiteralPath $launcher)) {
  throw (T "Non trovo $launcher" "Cannot find $launcher")
}

$startup = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startup 'Camilla Studio.lnk'

$arguments = '"' + $launcher + '"'
if (-not $OpenBrowser) { $arguments += ' /nobrowser' }

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
$shortcut.Arguments = $arguments
$shortcut.WorkingDirectory = $root
$shortcut.Description = T 'Avvia Camilla Studio senza finestre' 'Starts Camilla Studio without windows'
$icon = Join-Path $PSScriptRoot 'camilla-studio.ico'
if (Test-Path -LiteralPath $icon) { $shortcut.IconLocation = "$icon,0" }
$shortcut.Save()

Write-Host (T 'Avvio automatico attivato:' 'Autostart enabled:')
Write-Host "  $shortcutPath"
Write-Host "  -> wscript.exe $arguments"
Write-Host (T "Camilla Studio partira' da solo al prossimo accesso a Windows." 'Camilla Studio will start by itself the next time you sign in to Windows.')
if ($Host.Name -eq 'ConsoleHost' -and -not $env:WT_SESSION) { Start-Sleep -Seconds 3 }
