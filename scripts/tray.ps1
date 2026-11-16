# Camilla Studio - icona nell'area di notifica (vicino all'orologio).
#
# Avviato da start-studio-hidden.vbs, senza finestre. Mostra un'icona con il menu:
#   Apri Camilla Studio, Sincronizza volume di Windows, Riavvia CamillaDSP, Esci.
# Doppio clic sull'icona = apri Camilla Studio nel browser.
# Si chiude da solo se Camilla Studio viene spento (per esempio dal pulsante "Spegni Studio").
param(
  [int]$Port = 5010,
  [string]$BindHost = 'localhost'
)
$ErrorActionPreference = 'Stop'

# Lingua: italiano se Windows e' in italiano, inglese negli altri casi.
$script:IsIt = (Get-UICulture).Name -like 'it*'
function T([string]$it, [string]$en) { if ($script:IsIt) { $it } else { $en } }

# Una sola icona alla volta
$mutex = New-Object System.Threading.Mutex($false, 'Local\CamillaStudioTray')
if (-not $mutex.WaitOne(0)) { exit 0 }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$base = "http://${BindHost}:$Port"

function Invoke-Studio([string]$Path, $Body = $null) {
  try {
    if ($null -eq $Body) {
      return Invoke-RestMethod -Uri "$base$Path" -TimeoutSec 3
    }
    $json = $Body | ConvertTo-Json -Compress
    return Invoke-RestMethod -Uri "$base$Path" -Method Post -ContentType 'application/json' -Body $json -TimeoutSec 5
  } catch {
    return $null
  }
}

# Icona disegnata al volo: tre barre di un EQ su fondo scuro, accento arancio
function New-StudioIcon([bool]$Ok) {
  $bmp = New-Object System.Drawing.Bitmap 32, 32
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)
  $bg = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 25, 29, 35))
  $g.FillEllipse($bg, 1, 1, 30, 30)
  $color = if ($Ok) { [System.Drawing.Color]::FromArgb(255, 245, 165, 36) } else { [System.Drawing.Color]::FromArgb(255, 138, 148, 163) }
  $bar = New-Object System.Drawing.SolidBrush $color
  $g.FillRectangle($bar, 8, 14, 4, 10)
  $g.FillRectangle($bar, 14, 8, 4, 16)
  $g.FillRectangle($bar, 20, 12, 4, 12)
  $g.Dispose()
  return [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}

$iconOk = New-StudioIcon $true
$iconOff = New-StudioIcon $false

$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = $iconOff
$notify.Text = 'Camilla Studio'
$notify.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$itemOpen = $menu.Items.Add((T 'Apri Camilla Studio' 'Open Camilla Studio'))
$itemOpen.Font = New-Object System.Drawing.Font($itemOpen.Font, [System.Drawing.FontStyle]::Bold)
[void]$menu.Items.Add('-')
$itemSync = New-Object System.Windows.Forms.ToolStripMenuItem (T 'Sincronizza volume di Windows' 'Sync Windows volume')
$itemSync.CheckOnClick = $false
[void]$menu.Items.Add($itemSync)
$itemUnmute = $menu.Items.Add((T 'Togli mute (volume di Windows non letto)' 'Unmute (Windows volume not read)'))
$itemUnmute.Visible = $false
$itemRestart = $menu.Items.Add((T 'Riavvia CamillaDSP' 'Restart CamillaDSP'))
[void]$menu.Items.Add('-')
$itemQuit = $menu.Items.Add((T 'Esci (lascia acceso CamillaDSP)' 'Quit (leave CamillaDSP running)'))
$itemQuitAll = $menu.Items.Add((T 'Esci e ferma CamillaDSP' 'Quit and stop CamillaDSP'))
$notify.ContextMenuStrip = $menu

$script:status = $null
$script:failures = 0
$script:everSeen = $false

function Update-Status {
  $s = Invoke-Studio '/api/system'
  $script:status = $s
  if ($null -eq $s) {
    $script:failures++
    $notify.Icon = $iconOff
    $notify.Text = T 'Camilla Studio - non raggiungibile' 'Camilla Studio - unreachable'
    # Studio spento (dopo essere stato acceso): l'icona se ne va
    if ($script:everSeen -and $script:failures -ge 3) { Stop-Tray }
    # mai partito in 60 s: inutile restare
    if (-not $script:everSeen -and $script:failures -ge 30) { Stop-Tray }
    return
  }
  $script:failures = 0
  $script:everSeen = $true
  $cam = $s.camilladsp
  $vs = $s.volume_sync
  $running = $cam.state -eq 'managed' -or $cam.state -eq 'attached'
  # Sicurezza: finche' il suono e' in mute in attesa del volume di Windows, icona grigia
  $safety = if ($vs.enabled) { [string]$vs.safety } else { 'off' }
  $muted = $safety -eq 'muted-waiting' -or $safety -eq 'timeout'
  $notify.Icon = if ($running -and -not $muted) { $iconOk } else { $iconOff }
  $camText = switch ($cam.state) {
    'managed' { T 'CamillaDSP attivo' 'CamillaDSP running' }
    'attached' { T 'CamillaDSP attivo (esterno)' 'CamillaDSP running (external)' }
    'waiting' { T 'CamillaDSP in avvio' 'CamillaDSP starting' }
    default { T 'CamillaDSP fermo' 'CamillaDSP stopped' }
  }
  $syncText = if ($vs.enabled) { T 'sync volume ON' 'volume sync ON' } else { T 'sync volume OFF' 'volume sync OFF' }
  $text = "Camilla Studio - $camText, $syncText"
  if ($safety -eq 'timeout') { $text = T 'Camilla Studio - IN MUTE: volume di Windows non letto' 'Camilla Studio - MUTED: Windows volume not read' }
  elseif ($safety -eq 'muted-waiting') { $text = T 'Camilla Studio - in mute, attendo il volume di Windows' 'Camilla Studio - muted, waiting for Windows volume' }
  if ($s.studio.edit_locked) { $text = $text -replace '^Camilla Studio', "Camilla Studio [$(T 'BLOCCATO' 'LOCKED')]" }
  $itemUnmute.Visible = ($safety -eq 'timeout')
  if ($text.Length -gt 63) { $text = $text.Substring(0, 63) }
  $notify.Text = $text
  $itemSync.Checked = [bool]$vs.enabled
  $itemSync.Enabled = -not ($vs.available -eq $false)
  $itemRestart.Enabled = [bool]$cam.manage
  $itemQuitAll.Enabled = [bool]$cam.manage -and $cam.state -eq 'managed'
}

function Open-Studio { Start-Process $base }

function Stop-Tray {
  $timer.Stop()
  $notify.Visible = $false
  $notify.Dispose()
  [System.Windows.Forms.Application]::Exit()
}

$notify.add_DoubleClick({ Open-Studio })
$notify.add_MouseClick({
  param($sender, $e)
  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Open-Studio }
})
$itemOpen.add_Click({ Open-Studio })
$itemSync.add_Click({
  $enable = -not $itemSync.Checked
  [void](Invoke-Studio '/api/system/volume-sync' @{ enabled = $enable })
  Update-Status
})
$itemUnmute.add_Click({
  $answer = [System.Windows.Forms.MessageBox]::Show(
    (T "Togliere il mute? Il volume di Windows non e' stato letto: il suono potrebbe partire forte." 'Unmute? The Windows volume was not read: the sound may start loud.'),
    'Camilla Studio', 'YesNo', 'Warning')
  if ($answer -ne 'Yes') { return }
  [void](Invoke-Studio '/api/system/volume-sync/unmute' @{})
  Update-Status
})
$itemRestart.add_Click({
  [void](Invoke-Studio '/api/system/camilladsp/restart' @{})
  Update-Status
})
function Request-Shutdown([bool]$StopCamilla) {
  # L'icona se ne va solo se Studio ha risposto: altrimenti e' ancora acceso e lo si segnala.
  $answer = Invoke-Studio '/api/system/shutdown' @{ stop_camilladsp = $StopCamilla }
  if ($null -eq $answer) {
    $notify.BalloonTipTitle = 'Camilla Studio'
    $notify.BalloonTipText = T 'Spegnimento non riuscito: Studio non ha risposto.' 'Shutdown failed: Studio did not respond.'
    $notify.BalloonTipIcon = 'Error'
    $notify.ShowBalloonTip(5000)
    return
  }
  Stop-Tray
}
$itemQuit.add_Click({ Request-Shutdown $false })
$itemQuitAll.add_Click({
  $answer = [System.Windows.Forms.MessageBox]::Show(
    (T "Fermare anche CamillaDSP? L'audio si interrompe." 'Stop CamillaDSP too? Audio will be interrupted.'),
    'Camilla Studio', 'YesNo', 'Warning')
  if ($answer -ne 'Yes') { return }
  Request-Shutdown $true
})
$menu.add_Opening({ Update-Status })

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 2000
$timer.add_Tick({ Update-Status })
$timer.Start()
Update-Status

[System.Windows.Forms.Application]::Run()
$mutex.ReleaseMutex()
