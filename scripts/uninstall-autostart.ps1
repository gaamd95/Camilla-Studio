# Camilla Studio - toglie l'avvio automatico con Windows.
#
# Elimina il collegamento "Camilla Studio" creato da install-autostart.ps1 nella cartella
# Esecuzione automatica dell'utente. Non ferma Camilla Studio se e' acceso in questo momento.
#
# Uso (clic destro > Esegui con PowerShell, oppure da un terminale):
#   powershell -ExecutionPolicy Bypass -File scripts\uninstall-autostart.ps1
$ErrorActionPreference = 'Stop'

$startup = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startup 'Camilla Studio.lnk'

if (Test-Path -LiteralPath $shortcutPath) {
  Remove-Item -LiteralPath $shortcutPath -Force
  Write-Host "Avvio automatico disattivato: eliminato $shortcutPath"
} else {
  Write-Host "Avvio automatico non attivo: nessun collegamento in $startup"
}
if ($Host.Name -eq 'ConsoleHost' -and -not $env:WT_SESSION) { Start-Sleep -Seconds 3 }
