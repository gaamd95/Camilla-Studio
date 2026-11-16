# Camilla Studio - toglie l'avvio automatico con Windows.
#
# Elimina il collegamento "Camilla Studio" creato da install-autostart.ps1 nella cartella
# Esecuzione automatica dell'utente. Non ferma Camilla Studio se e' acceso in questo momento.
#
# Uso (clic destro > Esegui con PowerShell, oppure da un terminale):
#   powershell -ExecutionPolicy Bypass -File scripts\uninstall-autostart.ps1
$ErrorActionPreference = 'Stop'

# Lingua: italiano se Windows e' in italiano, inglese negli altri casi.
$script:IsIt = (Get-UICulture).Name -like 'it*'
function T([string]$it, [string]$en) { if ($script:IsIt) { $it } else { $en } }

$startup = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startup 'Camilla Studio.lnk'

if (Test-Path -LiteralPath $shortcutPath) {
  Remove-Item -LiteralPath $shortcutPath -Force
  Write-Host (T "Avvio automatico disattivato: eliminato $shortcutPath" "Autostart disabled: deleted $shortcutPath")
} else {
  Write-Host (T "Avvio automatico non attivo: nessun collegamento in $startup" "Autostart not enabled: no shortcut in $startup")
}
if ($Host.Name -eq 'ConsoleHost' -and -not $env:WT_SESSION) { Start-Sleep -Seconds 3 }
