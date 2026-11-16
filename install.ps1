<#
.SYNOPSIS
  Installazione guidata di Camilla Studio + CamillaDSP (Windows).

.DESCRIPTION
  Da una copia fresca del repository porta a un sistema funzionante: controlla Node.js,
  scarica CamillaDSP (release ufficiale GitHub HEnquist/camilladsp), prepara cartelle,
  statefile e una config minima, scrive studio.yml, compila Studio e, a richiesta,
  attiva l'avvio automatico e avvia tutto.
  Si puo' rilanciare quando si vuole: non sovrascrive mai config, coeffs, statefile.yml
  o studio.yml esistenti (prima fa una copia di sicurezza).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File install.ps1
  powershell -ExecutionPolicy Bypass -File install.ps1 -DryRun -Unattended -InstallDir D:\camilladsp
  powershell -ExecutionPolicy Bypass -File install.ps1 -CamillaZip C:\temp\camilladsp-windows-amd64.zip
  powershell -ExecutionPolicy Bypass -File install.ps1 -Lang en
#>
[CmdletBinding()]
param(
  [string]$InstallDir = 'C:\camilladsp',
  [string]$CamillaVersion = '4.1.3',
  [string]$CamillaZip,                     # zip gia' scaricato (installazione offline)
  [switch]$SkipDownload,                   # camilladsp.exe e' gia' nella cartella
  [Alias('WhatIf')][switch]$DryRun,        # mostra cosa farebbe, senza modificare nulla
  [switch]$Unattended,                     # nessuna domanda: usa i parametri e i default
  [switch]$Yes,                            # con -Unattended: accetta il download di CamillaDSP
  [switch]$InstallNode,                    # con -Unattended: installa Node.js con winget se manca
  [ValidateSet('', 'Wasapi', 'Asio')][string]$CaptureType = '',
  [string]$CaptureDevice,                  # vuoto = dispositivo predefinito (solo Wasapi)
  [ValidateSet('', 'Wasapi', 'Asio')][string]$PlaybackType = '',
  [string]$PlaybackDevice,
  [int]$SampleRate = 48000,
  [int]$ChannelsIn = 2,
  [int]$ChannelsOut = 2,
  [int]$ChunkSize = 1024,
  [int]$CamillaPort = 1234,
  [switch]$NoDeviceScan,                   # non interrogare CamillaDSP per l'elenco dispositivi
  [switch]$Autostart,                      # attiva l'avvio automatico (con -Unattended)
  [switch]$StartNow,                       # avvia Studio alla fine (con -Unattended)
  [ValidateSet('it', 'en')][string]$Lang   # lingua dei messaggi (default: lingua di Windows)
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

# Lingua: -Lang it|en, altrimenti italiano se Windows e' in italiano, inglese negli altri casi.
if (-not $Lang) { $Lang = if ((Get-UICulture).Name -like 'it*') { 'it' } else { 'en' } }
function T([string]$it, [string]$en) { if ($Lang -eq 'it') { $it } else { $en } }

$Repo = $PSScriptRoot
$LogFile = Join-Path $Repo 'data\install.log'
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$Summary = New-Object System.Collections.ArrayList

# ----------------------------------------------------------------- utilita'
function Write-Log([string]$Text) {
  if ($DryRun) { return }
  try {
    $dir = Split-Path -Parent $LogFile
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    Add-Content -LiteralPath $LogFile -Value ('{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Text)
  } catch { }
}
function Say([string]$Text, [string]$Color = 'Gray') { Write-Host $Text -ForegroundColor $Color; Write-Log $Text }
function Title([string]$Text) { Write-Host ''; Say "== $Text" 'Cyan' }
function Plan([string]$Text) { Say "[$(T 'SIMULAZIONE' 'DRY RUN')] $Text" 'Yellow' }
function Fail([string]$Text) { Say "$(T 'ERRORE' 'ERROR'): $Text" 'Red'; Write-Log (T 'Installazione interrotta.' 'Installation aborted.'); exit 1 }
function Add-Summary([string]$Text) { [void]$Summary.Add($Text) }

# Risposta da parametro, default (-Unattended) o domanda.
function Ask([string]$Question, [string]$Default, [string]$Given) {
  if ($Given) { return $Given }
  if ($Unattended) { return $Default }
  $suffix = if ($Default) { " [$Default]" } else { '' }
  $answer = Read-Host "$Question$suffix"
  if ([string]::IsNullOrWhiteSpace($answer)) { return $Default }
  return $answer.Trim()
}
function AskYesNo([string]$Question, [bool]$Default, [Nullable[bool]]$Forced = $null) {
  if ($null -ne $Forced) { return [bool]$Forced }
  if ($Unattended) { return $Default }
  $hint = if ($Default) { T 'S/n' 'Y/n' } else { T 's/N' 'y/N' }
  while ($true) {
    $a = (Read-Host "$Question ($hint)").Trim().ToLower()
    if ($a -eq '') { return $Default }
    if ($a -in 's', 'si', 'y', 'yes') { return $true }
    if ($a -in 'n', 'no') { return $false }
  }
}
function Write-Utf8([string]$Path, [string]$Text) {
  [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding($false)))
}
function Yq([string]$s) { "'" + ($s -replace "'", "''") + "'" }   # stringa YAML tra apici singoli
function Fwd([string]$p) { $p -replace '\\', '/' }

# ------------------------------------------------------------ 1. prerequisiti
function Get-NodeVersion {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $cmd) { return $null }
  try { return [version](((& node -v) -replace '^v', '').Trim()) } catch { return $null }
}
function Test-Prerequisites {
  Title (T '1. Controllo dei prerequisiti' '1. Checking prerequisites')
  if ($env:OS -ne 'Windows_NT') { Fail (T 'Questo installer funziona solo su Windows.' 'This installer only works on Windows.') }
  if ($PSVersionTable.PSVersion -lt [version]'5.1') { Fail (T 'Serve PowerShell 5.1 o superiore.' 'PowerShell 5.1 or newer is required.') }
  Say "Windows OK, PowerShell $($PSVersionTable.PSVersion)"

  $min = [version]'22.18'
  $v = Get-NodeVersion
  if ($v -and $v -ge $min) { Say "Node.js $v OK"; Add-Summary "Node.js $v"; }
  else {
    if ($v) { Say (T "Node.js $v e' troppo vecchio: serve $min o superiore." "Node.js $v is too old: $min or newer is required.") 'Yellow' }
    else { Say (T 'Node.js non trovato: serve per far girare Camilla Studio.' 'Node.js not found: it is needed to run Camilla Studio.') 'Yellow' }
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if (-not $winget) { Fail (T 'Installa Node.js LTS da https://nodejs.org e rilancia install.ps1.' 'Install Node.js LTS from https://nodejs.org and run install.ps1 again.') }
    Say (T 'Posso installarlo con:  winget install OpenJS.NodeJS.LTS' 'I can install it with:  winget install OpenJS.NodeJS.LTS')
    $forced = if ($InstallNode) { $true } else { $null }
    if ($DryRun) { Plan (T 'winget install OpenJS.NodeJS.LTS (dopo conferma)' 'winget install OpenJS.NodeJS.LTS (after confirmation)') }
    elseif (AskYesNo (T 'Installare Node.js LTS ora?' 'Install Node.js LTS now?') $false $forced) {
      winget install OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
      $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
      $v = Get-NodeVersion
      if (-not $v -or $v -lt $min) {
        Fail (T 'Node.js installato ma non ancora visibile: chiudi questa finestra, aprine una nuova e rilancia install.ps1.' 'Node.js is installed but not visible yet: close this window, open a new one and run install.ps1 again.')
      }
      Say (T "Node.js $v installato" "Node.js $v installed") 'Green'; Add-Summary (T "Node.js $v (installato con winget)" "Node.js $v (installed with winget)")
    }
    else { Fail (T 'Senza Node.js non posso continuare. Installalo e rilancia.' 'I cannot continue without Node.js. Install it and run again.') }
  }
  if (Get-Command git -ErrorAction SilentlyContinue) { Say (T 'git presente (facoltativo)' 'git found (optional)') } else { Say (T 'git non presente (facoltativo: serve solo per aggiornare con git pull)' 'git not found (optional: only needed to update with git pull)') }
}

# ------------------------------------------------- 2. cartella di CamillaDSP
function Initialize-InstallDir {
  Title (T '2. Cartella di CamillaDSP' '2. CamillaDSP folder')
  $script:InstallDir = Ask (T 'Cartella di installazione di CamillaDSP' 'CamillaDSP install folder') $InstallDir ($(if ($PSBoundParameters.ContainsKey('InstallDir')) { $InstallDir }))
  $script:InstallDir = [IO.Path]::GetFullPath($script:InstallDir).TrimEnd('\')
  Say "$(T 'Cartella' 'Folder'): $script:InstallDir"
  $exists = Test-Path -LiteralPath $script:InstallDir
  $hasContent = $exists -and (@(Get-ChildItem -LiteralPath $script:InstallDir -Force).Count -gt 0)
  if ($hasContent) {
    $backup = $script:InstallDir + '_backup_' + $Stamp
    Say (T "La cartella esiste gia' e contiene dei file. Copia di sicurezza in: $backup" "The folder already exists and contains files. Backup to: $backup") 'Yellow'
    if ($DryRun) { Plan (T "copia ricorsiva $script:InstallDir -> $backup" "recursive copy $script:InstallDir -> $backup") }
    else {
      Copy-Item -LiteralPath $script:InstallDir -Destination $backup -Recurse -Force
      Say (T 'Copia di sicurezza completata.' 'Backup completed.') 'Green'
      Add-Summary "Backup: $backup"
    }
    Say (T 'Config, coeffs e statefile esistenti NON verranno sovrascritti.' 'Existing config, coeffs and statefile will NOT be overwritten.')
  }
  foreach ($sub in '', 'configs', 'coeffs') {
    $p = if ($sub) { Join-Path $script:InstallDir $sub } else { $script:InstallDir }
    if (Test-Path -LiteralPath $p) { continue }
    if ($DryRun) { Plan (T "crea cartella $p" "create folder $p") } else { New-Item -ItemType Directory -Path $p -Force | Out-Null }
  }
}

# ------------------------------------------------------ 3. CamillaDSP (exe)
function Install-Camilla {
  Title "3. CamillaDSP $CamillaVersion"
  $exe = Join-Path $InstallDir 'camilladsp.exe'
  $script:CamillaExe = $exe
  if (Test-Path -LiteralPath $exe) {
    $ver = try { (& $exe --version 2>$null | Select-Object -First 1) } catch { '?' }
    Say (T "Trovato camilladsp.exe esistente ($ver)." "Found existing camilladsp.exe ($ver).") 'Yellow'
    $keep = $SkipDownload -or (-not $CamillaZip -and (AskYesNo (T 'Mantenere questo camilladsp.exe (nessun download)?' 'Keep this camilladsp.exe (no download)?') $true))
    if ($keep) {
      Say (T 'Uso il camilladsp.exe esistente.' 'Using the existing camilladsp.exe.'); Add-Summary (T "CamillaDSP: esistente ($ver)" "CamillaDSP: existing ($ver)"); return
    }
  }
  elseif ($SkipDownload) {
    if ($DryRun) { Plan (T "(-SkipDownload) camilladsp.exe dovra' essere presente in $InstallDir" "(-SkipDownload) camilladsp.exe must be present in $InstallDir") ; return }
    Fail (T "-SkipDownload ma camilladsp.exe non esiste in $InstallDir." "-SkipDownload given but camilladsp.exe does not exist in $InstallDir.")
  }

  $zip = $CamillaZip
  $tmp = Join-Path $env:TEMP ("camilla-install-" + $Stamp)
  if ($zip) {
    if (-not (Test-Path -LiteralPath $zip)) { Fail (T "Non trovo il file -CamillaZip: $zip" "Cannot find the -CamillaZip file: $zip") }
    Say (T "Uso lo zip locale: $zip" "Using the local zip: $zip")
  }
  else {
    $api = "https://api.github.com/repos/HEnquist/camilladsp/releases/tags/v$CamillaVersion"
    Say (T "Interrogo la release ufficiale: $api" "Querying the official release: $api")
    try { $rel = Invoke-RestMethod -Uri $api -Headers @{ 'User-Agent' = 'camilla-studio-installer' } }
    catch { Fail (T "Release v$CamillaVersion non raggiungibile ($($_.Exception.Message)). Scarica lo zip a mano e usa -CamillaZip <file>." "Release v$CamillaVersion is not reachable ($($_.Exception.Message)). Download the zip by hand and use -CamillaZip <file>.") }
    $assets = @($rel.assets | Where-Object { $_.name -match 'windows' -and $_.name -match '\.zip$' })
    if ($assets.Count -eq 0) { Fail (T 'Nessun archivio Windows (.zip) in questa release.' 'No Windows archive (.zip) in this release.') }
    $asset = @($assets | Where-Object { $_.name -match 'amd64|x86_64|x64' } | Select-Object -First 1)[0]
    if (-not $asset) { $asset = $assets[0] }
    $mb = [math]::Round($asset.size / 1MB, 1)
    Say "$(T 'File:       ' 'File:       ')$($asset.name)"
    Say "URL:        $($asset.browser_download_url)"
    Say "$(T 'Dimensione: ' 'Size:       ')$mb MB"
    if ($DryRun) { Plan (T "scarica $($asset.browser_download_url) in $tmp, estrae, copia camilladsp.exe in $InstallDir" "download $($asset.browser_download_url) to $tmp, extract, copy camilladsp.exe to $InstallDir"); return }
    if (-not (AskYesNo (T 'Scaricare e installare questo file?' 'Download and install this file?') $true $(if ($Yes) { $true }))) {
      Fail (T 'Download rifiutato. Usa -CamillaZip <file> per un installazione offline.' 'Download declined. Use -CamillaZip <file> for an offline install.')
    }
    New-Item -ItemType Directory -Path $tmp -Force | Out-Null
    $zip = Join-Path $tmp $asset.name
    Say (T 'Download in corso...' 'Downloading...')
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip -UseBasicParsing
    if ($asset.PSObject.Properties['digest'] -and $asset.digest -match '^sha256:(.+)$') {
      $expected = $Matches[1]
      $actual = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
      if ($actual -ine $expected) { Fail (T "SHA256 non corrisponde (atteso $expected, ottenuto $actual). File scartato." "SHA256 mismatch (expected $expected, got $actual). File discarded.") }
      Say (T "SHA256 verificato: $actual" "SHA256 verified: $actual") 'Green'
    }
  }
  if ($DryRun) { Plan (T "estrai $zip e copia camilladsp.exe in $InstallDir" "extract $zip and copy camilladsp.exe to $InstallDir"); return }
  if (-not (Test-Path -LiteralPath $tmp)) { New-Item -ItemType Directory -Path $tmp -Force | Out-Null }
  $out = Join-Path $tmp 'estratto'
  try { Expand-Archive -LiteralPath $zip -DestinationPath $out -Force } catch { Fail (T "L'archivio non si estrae: $($_.Exception.Message)" "The archive cannot be extracted: $($_.Exception.Message)") }
  $found = Get-ChildItem -LiteralPath $out -Recurse -Filter 'camilladsp.exe' | Select-Object -First 1
  if (-not $found) { Fail (T "camilladsp.exe non trovato nell'archivio." "camilladsp.exe not found in the archive.") }
  if (Test-Path -LiteralPath $exe) { Move-Item -LiteralPath $exe -Destination ($exe + '.old-' + $Stamp) -Force }
  Copy-Item -LiteralPath $found.FullName -Destination $exe -Force
  Say ((T 'SHA256 di camilladsp.exe: ' 'SHA256 of camilladsp.exe: ') + (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash)
  Say (T 'camilladsp.exe installato.' 'camilladsp.exe installed.') 'Green'
  Add-Summary (T "CamillaDSP $CamillaVersion installato in $InstallDir" "CamillaDSP $CamillaVersion installed in $InstallDir")
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

# --------------------------------------------- 4. statefile (e rilevamento)
function Get-ExistingConfig {
  # Config gia' usabile: dal statefile esistente, oppure un qualunque .yml in configs\
  $state = Join-Path $InstallDir 'statefile.yml'
  if (Test-Path -LiteralPath $state) {
    $m = Select-String -LiteralPath $state -Pattern '^config_path:\s*(.+?)\s*$' | Select-Object -First 1
    if ($m) {
      $p = $m.Matches[0].Groups[1].Value.Trim("'", '"') -replace '^\\\\\?\\', ''
      if ($p -and $p -ne 'null' -and (Test-Path -LiteralPath $p)) { return $p }
    }
  }
  $dir = Join-Path $InstallDir 'configs'
  if (Test-Path -LiteralPath $dir) {
    $c = Get-ChildItem -LiteralPath $dir -Filter '*.yml' | Where-Object { $_.Name -ne 'default.yml' } | Sort-Object Name | Select-Object -First 1
    if ($c) { return $c.FullName }
  }
  return $null
}

function Write-Statefile([string]$ConfigPath) {
  $state = Join-Path $InstallDir 'statefile.yml'
  if (Test-Path -LiteralPath $state) { Say (T "statefile.yml esiste gia': lo lascio com'e'." "statefile.yml already exists: leaving it as is."); return }
  $text = "config_path: $(Yq $ConfigPath)`nmute:`n- true`n- true`n- true`n- true`n- true`nvolume:`n- -30.0`n- 0.0`n- 0.0`n- 0.0`n- 0.0`n"
  if ($DryRun) { Plan (T "crea statefile.yml (muto, -30 dB) con config_path = $ConfigPath" "create statefile.yml (muted, -30 dB) with config_path = $ConfigPath"); return }
  Write-Utf8 $state $text
  Say (T 'statefile.yml creato (tutto in mute, volume -30 dB: sicuro).' 'statefile.yml created (everything muted, volume -30 dB: safe).') 'Green'
}

# ------------------------------------------------------------- 5. dispositivi
function Get-CamillaDevices([string]$Kind, [string]$Type) {
  # Avvia camilladsp in modalita' "attesa config" (-w) su una porta casuale locale e chiede l'elenco.
  $port = Get-Random -Minimum 20000 -Maximum 29000
  $proc = $null; $ws = $null
  try {
    $proc = Start-Process -FilePath $script:CamillaExe -ArgumentList @('-w', '-p', "$port", '-a', '127.0.0.1') -WindowStyle Hidden -PassThru
    $none = [Threading.CancellationToken]::None
    $ok = $false
    for ($i = 0; $i -lt 25 -and -not $ok; $i++) {
      $ws = New-Object Net.WebSockets.ClientWebSocket
      try { $ws.ConnectAsync([Uri]"ws://127.0.0.1:$port", $none).Wait(); $ok = $true } catch { $ws.Dispose(); Start-Sleep -Milliseconds 300 }
    }
    if (-not $ok) { return $null }
    $name = "GetAvailable${Kind}Devices"
    $bytes = [Text.Encoding]::UTF8.GetBytes((@{ $name = $Type } | ConvertTo-Json -Compress))
    $seg = New-Object 'ArraySegment[byte]' -ArgumentList (, $bytes)
    $ws.SendAsync($seg, [Net.WebSockets.WebSocketMessageType]::Text, $true, $none).Wait()
    $cts = New-Object Threading.CancellationTokenSource 8000
    $buf = New-Object byte[] 65536
    $ms = New-Object IO.MemoryStream
    do {
      $r = $ws.ReceiveAsync((New-Object 'ArraySegment[byte]' -ArgumentList (, $buf)), $cts.Token).Result
      $ms.Write($buf, 0, $r.Count)
    } until ($r.EndOfMessage)
    $json = [Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json
    $reply = $json.$name
    if ($reply.result -ne 'Ok') { return $null }
    return @($reply.value | ForEach-Object { if ($_ -is [array]) { [string]$_[0] } else { [string]$_ } })
  }
  catch { Write-Log (T "Scansione dispositivi fallita: $($_.Exception.Message)" "Device scan failed: $($_.Exception.Message)"); return $null }
  finally {
    if ($ws) { try { $ws.Dispose() } catch { } }
    if ($proc -and -not $proc.HasExited) { try { $proc.Kill() } catch { } }
  }
}

function Select-Device([string]$Kind, [string]$Type, [string]$Given, [string]$Label) {
  if ($null -ne $Given) { return $Given }
  if ($Unattended) { return '' }
  Say ''
  Say (T "Dispositivo di ${Label} (${Type})." "${Label} device (${Type}).") 'White'
  if ($Type -eq 'Wasapi') { Say (T "  Wasapi: nome come in Windows > Suono, es. 'CABLE Output (VB-Audio Virtual Cable)'. Invio = dispositivo predefinito." "  Wasapi: name as in Windows > Sound, e.g. 'CABLE Output (VB-Audio Virtual Cable)'. Enter = default device.") }
  else { Say (T "  Asio: nome esatto del driver ASIO, es. 'Focusrite USB ASIO'. Obbligatorio." "  Asio: exact name of the ASIO driver, e.g. 'Focusrite USB ASIO'. Required.") }
  $list = $null
  if (-not $NoDeviceScan -and (Test-Path -LiteralPath $script:CamillaExe)) {
    Say (T '  Cerco i dispositivi (avvio CamillaDSP per un istante)...' '  Looking for devices (starting CamillaDSP for a moment)...')
    $list = Get-CamillaDevices $Kind $Type
  }
  if ($list -and $list.Count -gt 0) {
    for ($i = 0; $i -lt $list.Count; $i++) { Say ("  [{0}] {1}" -f ($i + 1), $list[$i]) }
    $a = Read-Host (T '  Numero dalla lista, oppure scrivi il nome (invio = predefinito/vuoto)' '  Number from the list, or type the name (Enter = default/empty)')
    if ($a -match '^\d+$' -and [int]$a -ge 1 -and [int]$a -le $list.Count) { return $list[[int]$a - 1] }
    return $a.Trim()
  }
  Say (T '  Elenco automatico non disponibile: scrivi il nome a mano.' '  Automatic list not available: type the name by hand.') 'Yellow'
  return (Read-Host (T '  Nome del dispositivo (invio = predefinito/vuoto)' '  Device name (Enter = default/empty)')).Trim()
}

function Select-Type([string]$Given, [string]$Label) {
  if ($Given) { return $Given }
  if ($Unattended) { return 'Wasapi' }
  while ($true) {
    $a = (Read-Host (T "Tipo di ${Label}: Wasapi (schede/cavi virtuali Windows) o Asio (driver ASIO) [Wasapi]" "${Label} type: Wasapi (Windows sound cards/virtual cables) or Asio (ASIO driver) [Wasapi]")).Trim()
    if ($a -eq '') { return 'Wasapi' }
    if ($a -ieq 'wasapi') { return 'Wasapi' }
    if ($a -ieq 'asio') { return 'Asio' }
  }
}

function New-ConfigText($cap, $play) {
  $sb = New-Object Text.StringBuilder
  $dev = { param($d) if ([string]::IsNullOrWhiteSpace($d.Device)) { 'null' } else { Yq $d.Device } }
  [void]$sb.AppendLine('# Config minima generata da install.ps1 (passthrough). Modificala da Camilla Studio.')
  [void]$sb.AppendLine('devices:')
  [void]$sb.AppendLine("  samplerate: $SampleRate")
  [void]$sb.AppendLine("  chunksize: $ChunkSize")
  [void]$sb.AppendLine('  capture:')
  [void]$sb.AppendLine("    type: $($cap.Type)")
  [void]$sb.AppendLine("    channels: $ChannelsIn")
  [void]$sb.AppendLine("    device: $(& $dev $cap)")
  [void]$sb.AppendLine('  playback:')
  [void]$sb.AppendLine("    type: $($play.Type)")
  [void]$sb.AppendLine("    channels: $ChannelsOut")
  [void]$sb.AppendLine("    device: $(& $dev $play)")
  if ($play.Type -eq 'Asio') { [void]$sb.AppendLine('    format: S32_LE') }
  if ($ChannelsIn -ne $ChannelsOut) {
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('mixers:')
    [void]$sb.AppendLine('  passthrough:')
    [void]$sb.AppendLine('    channels:')
    [void]$sb.AppendLine("      in: $ChannelsIn")
    [void]$sb.AppendLine("      out: $ChannelsOut")
    [void]$sb.AppendLine('    mapping:')
    $n = [math]::Min($ChannelsIn, $ChannelsOut)
    for ($i = 0; $i -lt $n; $i++) {
      [void]$sb.AppendLine("      - dest: $i")
      [void]$sb.AppendLine('        sources:')
      [void]$sb.AppendLine("          - channel: $i")
      [void]$sb.AppendLine('            gain: 0')
      [void]$sb.AppendLine('            inverted: false')
    }
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('pipeline:')
    [void]$sb.AppendLine('  - type: Mixer')
    [void]$sb.AppendLine('    name: passthrough')
  }
  return $sb.ToString()
}

function Initialize-Config {
  Title (T '4. Config e dispositivi' '4. Config and devices')
  $existing = Get-ExistingConfig
  if ($existing) {
    Say (T "Config esistente trovata: $existing" "Existing config found: $existing") 'Green'
    Say (T 'Salto la configurazione dei dispositivi e non genero nessuna config.' 'Skipping device setup; no config will be generated.')
    Add-Summary (T "Config: esistente ($existing)" "Config: existing ($existing)")
    Write-Statefile $existing
    return $existing
  }
  $target = Join-Path $InstallDir 'configs\default.yml'
  if (Test-Path -LiteralPath $target) {
    Say (T "configs\default.yml esiste gia': lo lascio com'e'." "configs\default.yml already exists: leaving it as is.")
    Write-Statefile $target
    return $target
  }

  $capType = Select-Type $CaptureType (T 'cattura (ingresso)' 'capture (input)')
  $capDev = Select-Device 'Capture' $capType $CaptureDevice (T 'cattura (ingresso)' 'capture (input)')
  $plType = Select-Type $PlaybackType (T 'riproduzione (uscita)' 'playback (output)')
  $plDev = Select-Device 'Playback' $plType $PlaybackDevice (T 'riproduzione (uscita)' 'playback (output)')
  if (-not $Unattended) {
    $script:SampleRate = [int](Ask (T 'Frequenza di campionamento (Hz)' 'Sample rate (Hz)') "$SampleRate" ($(if ($PSBoundParameters.ContainsKey('SampleRate')) { "$SampleRate" })))
    $script:ChannelsIn = [int](Ask (T 'Canali in ingresso' 'Input channels') "$ChannelsIn" ($(if ($PSBoundParameters.ContainsKey('ChannelsIn')) { "$ChannelsIn" })))
    $script:ChannelsOut = [int](Ask (T 'Canali in uscita' 'Output channels') "$ChannelsOut" ($(if ($PSBoundParameters.ContainsKey('ChannelsOut')) { "$ChannelsOut" })))
    $script:ChunkSize = [int](Ask (T 'Chunksize (campioni)' 'Chunksize (samples)') "$ChunkSize" ($(if ($PSBoundParameters.ContainsKey('ChunkSize')) { "$ChunkSize" })))
  }
  if (($capType -eq 'Asio' -and -not $capDev) -or ($plType -eq 'Asio' -and -not $plDev)) {
    Fail (T 'Con Asio il nome del dispositivo e'' obbligatorio.' 'With Asio the device name is required.')
  }
  $text = New-ConfigText @{ Type = $capType; Device = $capDev } @{ Type = $plType; Device = $plDev }
  if ($DryRun) {
    Plan (T "scrivi ${target}:" "write ${target}:")
    $text -split "`n" | ForEach-Object { Say "    $_" 'DarkGray' }
    Write-Statefile $target
    return $target
  }
  Write-Utf8 $target $text
  Say (T "Config scritta: $target" "Config written: $target") 'Green'
  $chk = ''; $code = 1
  try { $chk = & $script:CamillaExe --check $target 2>&1 | Out-String; $code = $LASTEXITCODE } catch { $chk = $_.Exception.Message }
  if ($code -eq 0) { Say (T 'Verifica della config (camilladsp --check): OK' 'Config check (camilladsp --check): OK') 'Green' }
  else {
    Say (T 'camilladsp --check ha segnalato problemi:' 'camilladsp --check reported problems:') 'Red'
    Say $chk 'Red'
    Say (T "Correggi $target (a mano o da Studio) e rilancia, oppure continua: Studio si apre comunque." "Fix $target (by hand or from Studio) and run again, or carry on: Studio opens anyway.") 'Yellow'
    Add-Summary (T 'ATTENZIONE: la config generata non ha passato --check' 'WARNING: the generated config did not pass --check')
  }
  Write-Statefile $target
  Add-Summary (T "Config generata: $target ($capType '$capDev' -> $plType '$plDev')" "Config generated: $target ($capType '$capDev' -> $plType '$plDev')")
  return $target
}

# ------------------------------------------------------------ 7. studio.yml
function Write-StudioYml([string]$ConfigPath) {
  Title '5. studio.yml'
  $example = Join-Path $Repo 'studio.example.yml'
  $dest = Join-Path $Repo 'studio.yml'
  if (-not (Test-Path -LiteralPath $example)) { Fail (T "Manca $example" "Missing $example") }
  $d = Fwd $InstallDir
  $camArgs = '["-p", "{0}", "-a", "127.0.0.1", "-s", "{1}/statefile.yml", "{2}"]' -f $CamillaPort, $d, (Fwd $ConfigPath)
  $map = [ordered]@{
    '^camilla_port:.*'     = "camilla_port: $CamillaPort"
    '^config_dir:.*'       = "config_dir: `"$d/configs`""
    '^coeff_dir:.*'        = "coeff_dir: `"$d/coeffs`""
    '^statefile_path:.*'   = "statefile_path: `"$d/statefile.yml`""
    '^log_file:.*'         = "log_file: `"$d/camilladsp.log`""
    '^  enabled:.*'        = '  enabled: true'
    '^  mute_until_synced:.*' = '  mute_until_synced: true'
    '^  manage:.*'         = '  manage: true'
    '^  exe:.*'            = "  exe: `"$d/camilladsp.exe`""
    '^  args:.*'           = "  args: $camArgs"
  }
  $lines = [IO.File]::ReadAllLines($example) | ForEach-Object {
    $l = $_
    foreach ($k in $map.Keys) { if ($l -match $k) { $l = $map[$k]; break } }
    $l
  }
  $text = ($lines -join "`r`n") + "`r`n"
  if (Test-Path -LiteralPath $dest) {
    $current = [IO.File]::ReadAllText($dest)
    if ($current.Replace("`r`n", "`n") -eq $text.Replace("`r`n", "`n")) { Say (T 'studio.yml e'' gia'' aggiornato.' 'studio.yml is already up to date.'); return }
    Say (T 'studio.yml esiste gia''.' 'studio.yml already exists.') 'Yellow'
    if (-not (AskYesNo (T 'Sostituirlo (ne faccio prima una copia di sicurezza)?' 'Replace it (I will make a backup first)?') $false)) {
      Say (T 'studio.yml lasciato com''e''. Controlla a mano percorsi e camilladsp.manage.' 'studio.yml left as is. Check paths and camilladsp.manage by hand.')
      Add-Summary (T 'studio.yml: esistente, non modificato' 'studio.yml: existing, not modified')
      return
    }
    if ($DryRun) { Plan (T "copia studio.yml in studio.yml.bak-$Stamp" "copy studio.yml to studio.yml.bak-$Stamp") }
    else { Copy-Item -LiteralPath $dest -Destination "$dest.bak-$Stamp" }
  }
  if ($DryRun) { Plan (T "scrivi $dest (camilladsp.manage: true, volume_sync.enabled: true)" "write $dest (camilladsp.manage: true, volume_sync.enabled: true)"); return }
  Write-Utf8 $dest $text
  Say (T "studio.yml scritto: $dest" "studio.yml written: $dest") 'Green'
  Add-Summary (T 'studio.yml scritto (camilladsp gestito da Studio, sincronizzazione volume attiva)' 'studio.yml written (camilladsp managed by Studio, volume sync on)')
}

# ------------------------------------------------------------- 8. build
function Build-Studio {
  Title (T '6. Dipendenze e compilazione' '6. Dependencies and build')
  if ($DryRun) { Plan 'npm.cmd ci'; Plan 'npm.cmd run build'; return }
  Push-Location $Repo
  try {
    Say (T 'npm.cmd ci (puo'' richiedere qualche minuto)...' 'npm.cmd ci (this may take a few minutes)...')
    cmd /c "npm.cmd ci"
    if ($LASTEXITCODE -ne 0) { Fail (T 'npm ci non e'' riuscito.' 'npm ci failed.') }
    Say 'npm.cmd run build...'
    cmd /c "npm.cmd run build"
    if ($LASTEXITCODE -ne 0) { Fail (T 'La compilazione non e'' riuscita.' 'The build failed.') }
  } finally { Pop-Location }
  Say (T 'Camilla Studio compilato.' 'Camilla Studio built.') 'Green'
  Add-Summary (T 'Studio compilato (npm ci + build)' 'Studio built (npm ci + build)')
}

# --------------------------------------------------- 9. avvio automatico / start
function Finish-Setup {
  Title (T '7. Avvio' '7. Start')
  $port = 5010
  $yml = Join-Path $Repo 'studio.yml'
  if (Test-Path -LiteralPath $yml) {
    $m = Select-String -LiteralPath $yml -Pattern '^port:\s*(\d+)' | Select-Object -First 1
    if ($m) { $port = [int]$m.Matches[0].Groups[1].Value }
  }
  $forcedAuto = if ($Autostart) { $true } else { $null }
  if (AskYesNo (T 'Avviare Camilla Studio automaticamente all''accesso a Windows?' 'Start Camilla Studio automatically when you sign in to Windows?') $false $forcedAuto) {
    if ($DryRun) { Plan 'scripts\install-autostart.ps1' }
    else { & (Join-Path $Repo 'scripts\install-autostart.ps1'); Add-Summary (T 'Avvio automatico: attivo (disattiva con scripts\uninstall-autostart.ps1)' 'Autostart: on (turn off with scripts\uninstall-autostart.ps1)') }
  } else { Add-Summary (T 'Avvio automatico: non attivato' 'Autostart: not enabled') }

  $forcedStart = if ($StartNow) { $true } else { $null }
  if (AskYesNo (T 'Avviare Camilla Studio adesso?' 'Start Camilla Studio now?') $true $forcedStart) {
    if ($DryRun) { Plan "wscript start-studio-hidden.vbs$(if ($Unattended) { ' /nobrowser' })" }
    else {
      $vbs = Join-Path $Repo 'start-studio-hidden.vbs'
      $a = @("`"$vbs`"")
      if ($Unattended) { $a += '/nobrowser' }
      Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\wscript.exe') -ArgumentList $a -WorkingDirectory $Repo
      Add-Summary (T "Studio avviato: http://localhost:$port" "Studio started: http://localhost:$port")
    }
  }
  return $port
}

# ----------------------------------------------------------------- principale
Write-Host ''
Say (T 'Camilla Studio + CamillaDSP - installazione guidata' 'Camilla Studio + CamillaDSP - guided installation') 'White'
if ($DryRun) { Say (T 'MODALITA'' SIMULAZIONE: non viene modificato nulla.' 'DRY RUN MODE: nothing will be changed.') 'Yellow' }
Write-Log (T "Avvio installazione (DryRun=$DryRun Unattended=$Unattended)" "Starting installation (DryRun=$DryRun Unattended=$Unattended)")

Test-Prerequisites
Initialize-InstallDir
Install-Camilla
$cfg = Initialize-Config
Write-StudioYml $cfg
Build-Studio
$port = Finish-Setup

Title (T 'Riepilogo' 'Summary')
foreach ($s in $Summary) { Say "  - $s" }
Say (T "  - Cartella CamillaDSP: $InstallDir" "  - CamillaDSP folder: $InstallDir")
Say (T "  - Log dell'installazione: $LogFile" "  - Installation log: $LogFile")
Say (T "  - Interfaccia: http://localhost:$port  (avvio manuale: start-studio.bat)" "  - Interface: http://localhost:$port  (manual start: start-studio.bat)")
Say (T '  - Sicurezza: il sistema parte in MUTE e a -30 dB; alza il volume solo dopo aver verificato i collegamenti.' '  - Safety: the system starts MUTED at -30 dB; raise the volume only after checking the connections.')
if ($DryRun) { Say (T 'Simulazione terminata: nessuna modifica effettuata.' 'Dry run finished: no changes were made.') 'Yellow' }
else { Say (T 'Installazione completata.' 'Installation completed.') 'Green' }
