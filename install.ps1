<#
.SYNOPSIS
  Installazione guidata di Camilla Studio + CamillaDSP (Windows).

.DESCRIPTION
  Da una copia fresca del repository porta a un sistema funzionante: controlla Node.js,
  scarica CamillaDSP (release ufficiale GitHub HEnquist/camilladsp), prepara cartelle,
  statefile e una config minima, scrive studio.yml, compila Studio e, a richiesta,
  attiva l'avvio automatico e avvia tutto.
  Si puo' rilanciare quando si vuole: non sovrascrive mai config, coeffs, statefile.yml
  o studio.yml esistenti (prima fa una copia di sicurezza). Dello statefile aggiorna solo
  config_path, se la config scelta e' un'altra; il dispositivo di una config cambia solo se
  lo chiedi tu (prima ne fa una copia .bak).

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
  [switch]$DesktopShortcut,                # crea il collegamento sul desktop (con -Unattended)
  [switch]$StartNow,                       # avvia Studio alla fine (con -Unattended)
  [ValidateSet('it', 'en')][string]$Lang   # lingua dei messaggi (default: lingua di Windows)
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# Parametri passati davvero (dentro le funzioni $PSBoundParameters e' quello della funzione).
$Bound = $PSBoundParameters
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
# Valore scalare YAML su una riga: toglie apici (singoli o doppi) o il commento finale.
function ConvertFrom-YamlScalar([string]$Raw) {
  $v = $Raw.Trim()
  if ($v -match "^'((?:[^']|'')*)'") { return ($Matches[1] -replace "''", "'") }
  if ($v -match '^"((?:[^"\\]|\\.)*)"') { return ($Matches[1] -replace '\\(["\\/])', '$1') }
  return ($v -replace '\s+#.*$', '').Trim()
}
function Get-NormPath([string]$p) { try { return [IO.Path]::GetFullPath($p).TrimEnd('\') } catch { return $p } }
function Test-SamePath([string]$a, [string]$b) { return (Get-NormPath $a) -ieq (Get-NormPath $b) }
# Scrittura atomica: file temporaneo nella stessa cartella, poi sostituzione.
function Write-Utf8Atomic([string]$Path, [string]$Text) {
  $tmp = "$Path.tmp-$Stamp"
  Write-Utf8 $tmp $Text
  if (Test-Path -LiteralPath $Path) { [IO.File]::Replace($tmp, $Path, [NullString]::Value) } else { Move-Item -LiteralPath $tmp -Destination $Path }
}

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
  $script:InstallDir = Ask (T 'Cartella di installazione di CamillaDSP' 'CamillaDSP install folder') $InstallDir ($(if ($Bound.ContainsKey('InstallDir')) { $InstallDir }))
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
# config_path dello statefile (senza il prefisso \\?\ che CamillaDSP a volte aggiunge), o $null.
function Get-StatefileConfigPath {
  $state = Join-Path $InstallDir 'statefile.yml'
  if (-not (Test-Path -LiteralPath $state -PathType Leaf)) { return $null }
  $m = Select-String -LiteralPath $state -Pattern '^config_path:(.*)$' | Select-Object -First 1
  if (-not $m) { return $null }
  $p = (ConvertFrom-YamlScalar $m.Matches[0].Groups[1].Value) -replace '^\\\\\?\\', ''
  if (-not $p -or $p -in 'null', '~') { return $null }
  return $p
}

# Nome di file che puo' essere una config: 'yaml' (.yml/.yaml), 'noext' (senza estensione .yml,
# per esempio salvata da CamillaGUI col nome esatto digitato) oppure $null (da ignorare).
function Get-ConfigFileKind([string]$Name) {
  if ($Name -in 'statefile.yml', 'studio.yml', 'studio.example.yml' -or $Name.StartsWith('.')) { return $null }
  $ext = [IO.Path]::GetExtension($Name)
  if ($ext -in '.yml', '.yaml') { return 'yaml' }
  if ($ext -match '^\.(exe|dll|bat|cmd|ps1|psm1|vbs|py|pyc|sh|lnk|log|txt|md|json|xml|ini|csv|wav|raw|dbl|pcm|flac|mp3|zip|gz|tar|7z|part|orig|swp|tmp.*|bak.*|old.*)$') { return $null }
  return 'noext'
}

# Controllo veloce: una config di CamillaDSP ha una chiave "devices:" in prima colonna.
function Test-CamillaConfigFile([string]$Path) {
  try {
    if ((Get-Item -LiteralPath $Path).Length -gt 1MB) { return $false }
    return [bool]([IO.File]::ReadAllText($Path) -match '(?m)^devices:')
  } catch { return $false }
}

# Config candidate: quella dello statefile (se il file esiste), poi le config nella cartella di
# CamillaDSP e in configs\ (.yml, .yaml e file senza estensione che sono config valide).
function Get-ConfigCandidates {
  $list = New-Object System.Collections.ArrayList
  $seen = @{}
  $fromState = Get-StatefileConfigPath
  if ($fromState -and (Test-Path -LiteralPath $fromState -PathType Leaf)) {
    $p = Get-NormPath $fromState
    $seen[$p.ToLower()] = $true
    [void]$list.Add([pscustomobject]@{ Path = $p; FromState = $true; NoExt = ((Get-ConfigFileKind (Split-Path -Leaf $p)) -ne 'yaml') })
  }
  foreach ($dir in $InstallDir, (Join-Path $InstallDir 'configs')) {
    if (-not (Test-Path -LiteralPath $dir -PathType Container)) { continue }
    $files = @(Get-ChildItem -LiteralPath $dir -File -Force | Sort-Object @{ Expression = { $_.Name -ieq 'default.yml' } }, Name)
    foreach ($f in $files) {
      $kind = Get-ConfigFileKind $f.Name
      if (-not $kind) { continue }
      $p = Get-NormPath $f.FullName
      if ($seen.ContainsKey($p.ToLower())) { continue }
      if (-not (Test-CamillaConfigFile $p)) { continue }
      $seen[$p.ToLower()] = $true
      [void]$list.Add([pscustomobject]@{ Path = $p; FromState = $false; NoExt = ($kind -eq 'noext') })
    }
  }
  return $list.ToArray()   # chi chiama usa @(...)
}

# Dispositivi di una config (blocco devices: > capture/playback > type/device, in stile a blocchi).
# DeviceLine = indice della riga "device:" (-1 se non c'e'), per la modifica minima.
function Get-ConfigDevices([string]$Path) {
  $lines = [IO.File]::ReadAllText($Path) -split "\r?\n"
  $res = @{
    Capture  = @{ Type = ''; Device = ''; DeviceLine = -1 }
    Playback = @{ Type = ''; Device = ''; DeviceLine = -1 }
  }
  $inDev = $false; $sec = $null; $secInd = -1; $child = -1
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $l = $lines[$i]
    if ($l -match '^\s*(#|$)') { continue }
    $ind = $l.Length - $l.TrimStart(' ').Length
    if ($ind -eq 0) { $inDev = $l -match '^devices:\s*(#.*)?$'; $sec = $null; continue }
    if (-not $inDev) { continue }
    if ($l -match '^ +(capture|playback):\s*(#.*)?$') {
      $sec = if ($Matches[1] -eq 'capture') { 'Capture' } else { 'Playback' }
      $secInd = $ind; $child = -1; continue
    }
    if ($sec -and $ind -le $secInd) { $sec = $null }
    if (-not $sec) { continue }
    if ($child -lt 0) { $child = $ind }
    if ($ind -eq $child -and $l -match '^ +(type|device):(.*)$') {
      $key = $Matches[1]
      $v = ConvertFrom-YamlScalar $Matches[2]
      if ($key -eq 'type') { $res[$sec].Type = $v }
      else {
        if ($v -in 'null', '~') { $v = '' }
        $res[$sec].Device = $v; $res[$sec].DeviceLine = $i
      }
    }
  }
  return $res
}

function Format-Device($d) {
  $name = if ($d.Device) { "'$($d.Device)'" } else { T '(predefinito)' '(default)' }
  return "$($d.Type) $name"
}
function Format-ConfigDevices([string]$Path) {
  try { $d = Get-ConfigDevices $Path } catch { return '' }
  if (-not $d.Capture.Type -and -not $d.Playback.Type) { return '' }
  return "$(Format-Device $d.Capture) -> $(Format-Device $d.Playback)"
}

# Riscrive SOLO la riga config_path dello statefile (mute, volume e il resto restano com'erano).
function Set-StatefileConfigPath([string]$ConfigPath) {
  $state = Join-Path $InstallDir 'statefile.yml'
  $raw = [IO.File]::ReadAllText($state)
  $nl = if ($raw -match "`r`n") { "`r`n" } else { "`n" }
  $lines = @($raw -split "\r?\n")
  $newLine = "config_path: $(Yq $ConfigPath)"
  $found = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match '^config_path:') { $lines[$i] = $newLine; $found = $true; break }
  }
  if (-not $found) { $lines = @($newLine) + $lines }
  Write-Utf8Atomic $state ($lines -join $nl)
}

function Write-Statefile([string]$ConfigPath) {
  $state = Join-Path $InstallDir 'statefile.yml'
  if (Test-Path -LiteralPath $state) {
    $current = Get-StatefileConfigPath
    if ($current -and (Test-SamePath $current $ConfigPath)) {
      Say (T "statefile.yml esiste gia' e punta a questa config: lo lascio com'e'." "statefile.yml already exists and points to this config: leaving it as is.")
      return
    }
    $was = if ($current) { $current } else { T '(nessuna)' '(none)' }
    if ($DryRun) { Plan (T "aggiorna config_path in statefile.yml: $was -> $ConfigPath (mute, volume e il resto invariati)" "update config_path in statefile.yml: $was -> $ConfigPath (mute, volume and the rest unchanged)"); return }
    Set-StatefileConfigPath $ConfigPath
    Say (T "statefile.yml: config_path aggiornato a $ConfigPath (era: $was; mute e volume invariati)." "statefile.yml: config_path updated to $ConfigPath (was: $was; mute and volume unchanged).") 'Green'
    Add-Summary (T "statefile.yml: config attiva -> $ConfigPath" "statefile.yml: active config -> $ConfigPath")
    return
  }
  $text = "config_path: $(Yq $ConfigPath)`nmute:`n- true`n- true`n- true`n- true`n- true`nvolume:`n- -30.0`n- 0.0`n- 0.0`n- 0.0`n- 0.0`n"
  if ($DryRun) { Plan (T "crea statefile.yml (muto, -30 dB) con config_path = $ConfigPath" "create statefile.yml (muted, -30 dB) with config_path = $ConfigPath"); return }
  Write-Utf8 $state $text
  Say (T 'statefile.yml creato (tutto in mute, volume -30 dB: sicuro).' 'statefile.yml created (everything muted, volume -30 dB: safe).') 'Green'
}

# File senza estensione .yml (CamillaGUI salva esattamente il nome digitato): propone di rinominarli.
function Rename-ExtensionlessConfigs($Cands) {
  $noext = @($Cands | Where-Object { $_.NoExt })
  if ($noext.Count -eq 0) { return }
  Say (T 'Config senza estensione .yml (CamillaGUI salva esattamente il nome digitato):' 'Configs without a .yml extension (CamillaGUI saves exactly the name you type):') 'Yellow'
  foreach ($c in $noext) { Say "  $($c.Path)" 'Yellow' }
  if ($Unattended) {
    Say (T 'Modalita'' non presidiata: non le rinomino. Aggiungi .yml a mano per vederle bene in Studio.' 'Unattended mode: not renaming them. Add .yml by hand so that Studio lists them properly.') 'Yellow'
    Add-Summary (T "ATTENZIONE: $($noext.Count) config senza estensione .yml (non rinominate)" "WARNING: $($noext.Count) config(s) without a .yml extension (not renamed)")
    return
  }
  if (-not (AskYesNo (T 'Rinominarle aggiungendo .yml?' 'Rename them by adding .yml?') $true)) {
    Add-Summary (T "ATTENZIONE: $($noext.Count) config senza estensione .yml (non rinominate)" "WARNING: $($noext.Count) config(s) without a .yml extension (not renamed)")
    return
  }
  foreach ($c in $noext) {
    $new = "$($c.Path).yml"
    if (Test-Path -LiteralPath $new) { Say (T "Esiste gia' ${new}: lascio $($c.Path) com'e'." "$new already exists: leaving $($c.Path) as is.") 'Yellow'; continue }
    if ($DryRun) {
      Plan (T "rinomina $($c.Path) -> $new" "rename $($c.Path) -> $new")
      if ($c.FromState) { Plan (T "aggiorna config_path in statefile.yml -> $new" "update config_path in statefile.yml -> $new") }
      continue
    }
    Move-Item -LiteralPath $c.Path -Destination $new
    if ($c.FromState) { Set-StatefileConfigPath $new }
    Say (T "Rinominata: $new" "Renamed: $new") 'Green'
    Add-Summary (T "Config rinominata: $new" "Config renamed: $new")
    $c.Path = $new; $c.NoExt = $false
  }
}

# Piu' config candidate: elenco numerato, predefinita quella dello statefile.
function Select-ConfigCandidate($Cands) {
  $def = 0
  for ($i = 0; $i -lt $Cands.Count; $i++) { if ($Cands[$i].FromState) { $def = $i; break } }
  if ($Cands.Count -eq 1) {
    Say (T "Config esistente trovata: $($Cands[0].Path)" "Existing config found: $($Cands[0].Path)") 'Green'
    return $Cands[0].Path
  }
  Say (T "Trovate $($Cands.Count) config esistenti:" "Found $($Cands.Count) existing configs:") 'White'
  for ($i = 0; $i -lt $Cands.Count; $i++) {
    $c = $Cands[$i]
    $tag = if ($c.FromState) { T '  <- statefile (config attiva)' '  <- statefile (active config)' } else { '' }
    $devs = Format-ConfigDevices $c.Path
    $color = if ($i -eq $def) { 'Green' } else { 'Gray' }
    Say ("  [{0}] {1}{2}" -f ($i + 1), $c.Path, $tag) $color
    if ($devs) { Say "      $devs" 'DarkGray' }
  }
  if ($Unattended) {
    $why = if ($Cands[$def].FromState) { T 'quella dello statefile' 'the one in the statefile' } else { T 'la prima dell''elenco' 'the first in the list' }
    Say (T "Modalita' non presidiata: uso $why ($($Cands[$def].Path))." "Unattended mode: using $why ($($Cands[$def].Path)).") 'Yellow'
    return $Cands[$def].Path
  }
  while ($true) {
    $a = (Read-Host (T "Quale config deve usare Studio? [$($def + 1)]" "Which config should Studio use? [$($def + 1)]")).Trim()
    if ($a -eq '') { return $Cands[$def].Path }
    if ($a -match '^\d+$' -and [int]$a -ge 1 -and [int]$a -le $Cands.Count) { return $Cands[[int]$a - 1].Path }
  }
}

# camilladsp --check su una config (generata o esistente); i problemi finiscono nel riepilogo.
function Invoke-ConfigCheck([string]$Path, [bool]$Generated) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  if (-not $script:CamillaExe -or -not (Test-Path -LiteralPath $script:CamillaExe)) {
    Say (T 'camilladsp.exe non presente: config non verificata con --check.' 'camilladsp.exe not present: config not verified with --check.') 'Yellow'
    return
  }
  $ErrorActionPreference = 'Continue'
  $chk = ''; $code = 1
  try { $chk = & $script:CamillaExe --check $Path 2>&1 | ForEach-Object { "$_" } | Out-String; $code = $LASTEXITCODE } catch { $chk = $_.Exception.Message }
  if ($code -eq 0) { Say (T 'Verifica della config (camilladsp --check): OK' 'Config check (camilladsp --check): OK') 'Green'; return }
  Say (T 'camilladsp --check ha segnalato problemi:' 'camilladsp --check reported problems:') 'Red'
  Say $chk 'Red'
  Say (T "Correggi $Path (a mano o da Studio) e rilancia, oppure continua: Studio si apre comunque." "Fix $Path (by hand or from Studio) and run again, or carry on: Studio opens anyway.") 'Yellow'
  if ($Generated) { Add-Summary (T 'ATTENZIONE: la config generata non ha passato --check' 'WARNING: the generated config did not pass --check') }
  else { Add-Summary (T "ATTENZIONE: la config $Path non ha passato camilladsp --check" "WARNING: the config $Path did not pass camilladsp --check") }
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
      if ($proc.HasExited) { return $null }   # non e' partito: inutile aspettare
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
    # la virgola tiene anche l'elenco vuoto (nessun dispositivo) distinto da $null (scansione fallita)
    return , [string[]]@($reply.value | ForEach-Object { if ($_ -is [array]) { [string]$_[0] } else { [string]$_ } })
  }
  catch { Write-Log (T "Scansione dispositivi fallita: $($_.Exception.Message)" "Device scan failed: $($_.Exception.Message)"); return $null }
  finally {
    if ($ws) { try { $ws.Dispose() } catch { } }
    if ($proc -and -not $proc.HasExited) { try { $proc.Kill() } catch { } }
  }
}

function Select-Device([string]$Kind, [string]$Type, [bool]$HasGiven, [string]$Given, [string]$Label) {
  if ($HasGiven) { return $Given }
  if ($Unattended) { return '' }
  Say ''
  Say (T "Dispositivo di ${Label} (${Type})." "${Label} device (${Type}).") 'White'
  if ($Type -eq 'Wasapi') { Say (T "  Wasapi: nome come in Windows > Suono, es. 'CABLE Output (VB-Audio Virtual Cable)'. Invio = dispositivo predefinito." "  Wasapi: name as in Windows > Sound, e.g. 'CABLE Output (VB-Audio Virtual Cable)'. Enter = default device.") }
  else { Say (T "  Asio: nome esatto del driver ASIO, es. 'Example USB ASIO'. Obbligatorio." "  Asio: exact name of the ASIO driver, e.g. 'Example USB ASIO'. Required.") }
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

# Genera una config minima (passthrough) scegliendo tipi e dispositivi; non tocca lo statefile.
function New-MinimalConfig([string]$Target) {
  $capType = Select-Type $CaptureType (T 'cattura (ingresso)' 'capture (input)')
  $capDev = Select-Device 'Capture' $capType $Bound.ContainsKey('CaptureDevice') $CaptureDevice (T 'cattura (ingresso)' 'capture (input)')
  $plType = Select-Type $PlaybackType (T 'riproduzione (uscita)' 'playback (output)')
  $plDev = Select-Device 'Playback' $plType $Bound.ContainsKey('PlaybackDevice') $PlaybackDevice (T 'riproduzione (uscita)' 'playback (output)')
  if (-not $Unattended) {
    $script:SampleRate = [int](Ask (T 'Frequenza di campionamento (Hz)' 'Sample rate (Hz)') "$SampleRate" ($(if ($Bound.ContainsKey('SampleRate')) { "$SampleRate" })))
    $script:ChannelsIn = [int](Ask (T 'Canali in ingresso' 'Input channels') "$ChannelsIn" ($(if ($Bound.ContainsKey('ChannelsIn')) { "$ChannelsIn" })))
    $script:ChannelsOut = [int](Ask (T 'Canali in uscita' 'Output channels') "$ChannelsOut" ($(if ($Bound.ContainsKey('ChannelsOut')) { "$ChannelsOut" })))
    $script:ChunkSize = [int](Ask (T 'Chunksize (campioni)' 'Chunksize (samples)') "$ChunkSize" ($(if ($Bound.ContainsKey('ChunkSize')) { "$ChunkSize" })))
  }
  if (($capType -eq 'Asio' -and -not $capDev) -or ($plType -eq 'Asio' -and -not $plDev)) {
    Fail (T 'Con Asio il nome del dispositivo e'' obbligatorio.' 'With Asio the device name is required.')
  }
  $text = New-ConfigText @{ Type = $capType; Device = $capDev } @{ Type = $plType; Device = $plDev }
  if ($DryRun) {
    Plan (T "scrivi ${Target}:" "write ${Target}:")
    $text -split "`n" | ForEach-Object { Say "    $_" 'DarkGray' }
    return $Target
  }
  Write-Utf8 $Target $text
  Say (T "Config scritta: $Target" "Config written: $Target") 'Green'
  Invoke-ConfigCheck $Target $true
  Add-Summary (T "Config generata: $Target ($capType '$capDev' -> $plType '$plDev')" "Config generated: $Target ($capType '$capDev' -> $plType '$plDev')")
  return $Target
}

# Modifica minima: riscrive solo il valore di "device:" nelle righe indicate (copia .bak prima).
function Set-ConfigDeviceLines([string]$Path, [hashtable]$NewValues) {
  $raw = [IO.File]::ReadAllText($Path)
  $nl = if ($raw -match "`r`n") { "`r`n" } else { "`n" }
  $lines = @($raw -split "\r?\n")
  foreach ($idx in $NewValues.Keys) {
    $val = if ([string]::IsNullOrEmpty($NewValues[$idx])) { 'null' } else { Yq $NewValues[$idx] }
    $lines[$idx] = ($lines[$idx] -replace '^( +device:).*$', '$1') + " $val"
  }
  $backup = "$Path.bak-$Stamp"
  if ($DryRun) {
    Plan (T "copia $Path in $backup e cambia solo la riga device:" "copy $Path to $backup and change only the device: line(s)")
    foreach ($idx in $NewValues.Keys) { Say "    $($lines[$idx].Trim())" 'DarkGray' }
    return
  }
  Copy-Item -LiteralPath $Path -Destination $backup
  Write-Utf8Atomic $Path ($lines -join $nl)
  Say (T "Config aggiornata: $Path (copia dell'originale: $backup)" "Config updated: $Path (copy of the original: $backup)") 'Green'
  Add-Summary (T "Config: dispositivo cambiato in $Path (originale in $backup)" "Config: device changed in $Path (original in $backup)")
}

# Confronta i dispositivi della config con quelli presenti; se mancano avvisa e propone di
# sceglierne un altro. Restituisce la config da usare (la stessa o una nuova generata).
function Confirm-ConfigDevices([string]$Path) {
  $dev = $null
  try { $dev = Get-ConfigDevices $Path } catch { }
  if (-not $dev -or (-not $dev.Capture.Type -and -not $dev.Playback.Type)) {
    Say (T 'Non riesco a leggere i dispositivi di questa config: non li verifico.' 'I cannot read the devices of this config: not checking them.') 'Yellow'
    return $Path
  }
  Say (T "Dispositivi: cattura $(Format-Device $dev.Capture), riproduzione $(Format-Device $dev.Playback)" "Devices: capture $(Format-Device $dev.Capture), playback $(Format-Device $dev.Playback)")
  $missing = @(); $unverified = $false
  foreach ($kind in 'Capture', 'Playback') {
    $d = $dev[$kind]
    if ($d.Type -notin 'Wasapi', 'Asio') { continue }           # File, Stdin, ...: niente da verificare
    if (-not $d.Device) { if ($d.Type -eq 'Asio') { $missing += $kind }; continue }   # Wasapi vuoto = predefinito
    if ($NoDeviceScan -or -not $script:CamillaExe -or -not (Test-Path -LiteralPath $script:CamillaExe)) { $unverified = $true; continue }
    $list = Get-CamillaDevices $kind $d.Type
    if ($null -eq $list) { $unverified = $true; continue }
    if (-not @($list | Where-Object { $_ -ieq $d.Device })) { $missing += $kind }
  }
  if ($missing.Count -eq 0) {
    if ($unverified) { Say (T 'Dispositivi non verificati (elenco non disponibile).' 'Devices not verified (list not available).') 'Yellow' }
    else { Say (T 'Dispositivi presenti su questo PC: OK' 'Devices present on this PC: OK') 'Green' }
    return $Path
  }
  $labels = @{ Capture = (T 'cattura' 'capture'); Playback = (T 'riproduzione' 'playback') }
  foreach ($kind in $missing) {
    $d = $dev[$kind]
    Say (T "ATTENZIONE: il dispositivo di $($labels[$kind]) $(Format-Device $d) non c'e' su questo PC." "WARNING: the $($labels[$kind]) device $(Format-Device $d) is not present on this PC.") 'Red'
  }
  Say (T 'Con questa config CamillaDSP si fermerebbe subito (dispositivo non trovato).' 'With this config CamillaDSP would stop right away (device not found).') 'Red'
  $warn = T "ATTENZIONE: dispositivo audio mancante in $Path (sceglilo in Studio o rilancia l'installer)" "WARNING: audio device missing in $Path (pick it in Studio or run the installer again)"
  if ($Unattended) {
    Say (T 'Modalita'' non presidiata: lascio la config com''e''.' 'Unattended mode: leaving the config as it is.') 'Yellow'
    Add-Summary $warn
    return $Path
  }
  $editable = @($missing | Where-Object { $dev[$_].DeviceLine -lt 0 }).Count -eq 0
  if ($editable) { Say (T '  [1] scegli un altro dispositivo dello stesso tipo (cambia solo la riga device:, prima una copia .bak)' '  [1] pick another device of the same type (only the device: line changes, a .bak copy first)') }
  Say (T '  [2] genera una nuova config minima e usa quella (questa resta com''e'')' '  [2] generate a new minimal config and use it (this one stays as it is)')
  Say (T '  [3] lascia la config com''e''' '  [3] leave the config as it is')
  $def = if ($editable) { '1' } else { '2' }
  while ($true) {
    $a = (Read-Host (T "Scelta [$def]" "Choice [$def]")).Trim()
    if ($a -eq '') { $a = $def }
    if ($a -eq '1' -and $editable) {
      $values = @{}
      foreach ($kind in $missing) {
        $d = $dev[$kind]
        $new = Select-Device $kind $d.Type $false '' $labels[$kind]
        if ($d.Type -eq 'Asio' -and -not $new) { Say (T 'Con Asio il nome del dispositivo e'' obbligatorio: lascio questo com''e''.' 'With Asio the device name is required: leaving this one as it is.') 'Yellow'; continue }
        $values[$d.DeviceLine] = $new
      }
      if ($values.Count -gt 0) { Set-ConfigDeviceLines $Path $values }
      if ($values.Count -lt $missing.Count) { Add-Summary $warn }
      return $Path
    }
    if ($a -eq '2') {
      $target = Join-Path $InstallDir 'configs\default.yml'
      if (Test-Path -LiteralPath $target) { $target = Join-Path $InstallDir "configs\default-$Stamp.yml" }
      return (New-MinimalConfig $target)
    }
    if ($a -eq '3') { Add-Summary $warn; return $Path }
  }
}

function Initialize-Config {
  Title (T '4. Config e dispositivi' '4. Config and devices')
  $cands = @(Get-ConfigCandidates)
  if ($cands.Count -gt 0) {
    Rename-ExtensionlessConfigs $cands
    $chosen = Select-ConfigCandidate $cands
    $final = Confirm-ConfigDevices $chosen
    if ($final -ne $chosen) { Write-Statefile $final; return $final }   # nuova config generata
    Say (T 'Non genero nessuna config nuova.' 'No new config will be generated.')
    if (-not $DryRun -or (Test-Path -LiteralPath $chosen)) { Invoke-ConfigCheck $chosen $false }
    Add-Summary (T "Config: esistente ($chosen)" "Config: existing ($chosen)")
    Write-Statefile $chosen
    return $chosen
  }
  $target = Join-Path $InstallDir 'configs\default.yml'
  if (Test-Path -LiteralPath $target) {
    Say (T "configs\default.yml esiste gia': lo lascio com'e'." "configs\default.yml already exists: leaving it as is.")
    Write-Statefile $target
    return $target
  }
  $target = New-MinimalConfig $target
  Write-Statefile $target
  return $target
}

# Avvii automatici rimasti dalla configurazione manuale (CamillaGUI, volume_sync, .bat).
# SOLO LETTURA: non modifica nulla, avvisa nel riepilogo.
function Find-OldAutostart {
  param(
    [string[]]$StartupFolders = @([Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('CommonStartup')),
    [string[]]$RunKeys = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Run', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run')
  )
  $pattern = 'camillagui|camilladsp|volume_sync'
  $own = 'camilla.?studio|start-studio'
  $found = New-Object System.Collections.ArrayList
  $isOld = {
    param([string]$Text)
    if ($Text -match $own) { return $false }
    return ($Text -match $pattern) -or ($InstallDir -and $Text.IndexOf($InstallDir, [StringComparison]::OrdinalIgnoreCase) -ge 0)
  }
  $shell = $null
  foreach ($folder in $StartupFolders) {
    if (-not $folder -or -not (Test-Path -LiteralPath $folder -PathType Container)) { continue }
    foreach ($f in @(Get-ChildItem -LiteralPath $folder -File -Force -ErrorAction SilentlyContinue)) {
      $target = ''
      if ($f.Extension -ieq '.lnk') {
        try {
          if (-not $shell) { $shell = New-Object -ComObject WScript.Shell }
          $lnk = $shell.CreateShortcut($f.FullName)   # legge soltanto (nessun Save)
          $target = "$($lnk.TargetPath) $($lnk.Arguments)".Trim()
        } catch { }
      }
      elseif ($f.Extension -in '.bat', '.cmd', '.vbs', '.ps1' -and $f.Length -lt 65536) {
        try { $target = [IO.File]::ReadAllText($f.FullName) } catch { }
      }
      if (& $isOld "$($f.Name) $target") { [void]$found.Add($f.FullName) }
    }
  }
  $skip = 'PSPath', 'PSParentPath', 'PSChildName', 'PSDrive', 'PSProvider'
  foreach ($key in $RunKeys) {
    $props = $null
    try { $props = Get-ItemProperty -LiteralPath $key -ErrorAction Stop } catch { continue }
    foreach ($p in $props.PSObject.Properties) {
      if ($p.Name -in $skip) { continue }
      if (& $isOld "$($p.Name) $($p.Value)") { [void]$found.Add("$key\$($p.Name) = $($p.Value)") }
    }
  }
  if ($found.Count -eq 0) { return }
  Say (T 'ATTENZIONE: questi programmi della vecchia configurazione partono ancora da soli all''accesso:' 'WARNING: these programs from the old setup still start automatically when you sign in:') 'Yellow'
  foreach ($x in $found) {
    Say "  $x" 'Yellow'
    Add-Summary (T "ATTENZIONE: avvio automatico della vecchia configurazione ancora attivo: $x" "WARNING: autostart from the old setup still active: $x")
  }
  Say (T '  Toglili a mano (Gestione attivita'' > App di avvio, o la cartella shell:startup): girerebbero insieme a Studio. L''installer non li modifica.' '  Remove them by hand (Task Manager > Startup apps, or the shell:startup folder): they would run alongside Studio. The installer does not change them.') 'Yellow'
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

  # Collegamento sul desktop: per riaprire Studio dopo averlo chiuso (si', di norma; senza domande solo con -DesktopShortcut)
  $forcedDesk = if ($DesktopShortcut) { $true } elseif ($Unattended) { $false } else { $null }
  if (AskYesNo (T 'Mettere il collegamento "Camilla Studio" sul desktop (per riaprirlo dopo averlo chiuso)?' 'Put a "Camilla Studio" shortcut on the desktop (to reopen it after closing it)?') $true $forcedDesk) {
    if ($DryRun) { Plan 'scripts\install-desktop-shortcut.ps1' }
    else { & (Join-Path $Repo 'scripts\install-desktop-shortcut.ps1'); Add-Summary (T 'Collegamento sul desktop: "Camilla Studio"' 'Desktop shortcut: "Camilla Studio"') }
  }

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
# Per i test: con CAMILLA_STUDIO_INSTALL_LIB=1 lo script, caricato con ". install.ps1",
# definisce solo le funzioni e non esegue nulla.
if ($env:CAMILLA_STUDIO_INSTALL_LIB -eq '1') { return }

Write-Host ''
Say (T 'Camilla Studio + CamillaDSP - installazione guidata' 'Camilla Studio + CamillaDSP - guided installation') 'White'
if ($DryRun) { Say (T 'MODALITA'' SIMULAZIONE: non viene modificato nulla.' 'DRY RUN MODE: nothing will be changed.') 'Yellow' }
Write-Log (T "Avvio installazione (DryRun=$DryRun Unattended=$Unattended)" "Starting installation (DryRun=$DryRun Unattended=$Unattended)")

Test-Prerequisites
Initialize-InstallDir
Install-Camilla
$cfg = Initialize-Config
Find-OldAutostart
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
