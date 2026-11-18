# Camilla Studio - lettore del brano in riproduzione su Windows (System Media Transport Controls).
# Avviato nascosto da server/services/nowPlaying.ts, solo mentre qualcuno guarda la vista Ascolto.
# stdout, una riga JSON per messaggio:
#   {"art":{"id":3,"type":"image/png","data":"<base64>"}}   copertina, solo quando cambia
#   {"state":"playing","app":"Spotify.exe","title":"...","artist":"...","album":"...",
#    "position":12.3,"duration":201.5,"updated":1763400000000,"art_id":3,
#    "can":{"play_pause":true,"next":true,"previous":true,"seek":false}}
#   {"state":"none"}                                        nessun lettore attivo
#   {"state":"none","error":"..."}                          lettura non riuscita
# Lo stato si riscrive quando cambia e comunque ogni 5 secondi (segnale di vita).
# stdin: {"cmd":"play_pause"} | {"cmd":"next"} | {"cmd":"previous"} | {"cmd":"seek","position":42.0}
# Termina quando stdin si chiude (il server non c'e' piu').
param(
  [int]$IntervalMs = 500,
  [int]$HeartbeatMs = 5000
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Write-Line([string]$line) {
  [Console]::Out.WriteLine($line)
  [Console]::Out.Flush()
}

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  [void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  [void][Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
} catch {
  Write-Line '{"state":"none","error":"unsupported"}'
  exit 2
}

$asTaskGeneric = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1

# Attende un'operazione WinRT (al massimo $TimeoutMs) e ne restituisce il risultato.
function Await($operation, [Type]$type, [int]$TimeoutMs = 3000) {
  $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($operation))
  if (-not $task.Wait($TimeoutMs)) { throw "timeout" }
  $task.Result
}

$T = @{
  Manager    = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
  Properties = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
  Stream     = [Windows.Storage.Streams.IRandomAccessStreamWithContentType]
  Bool       = [bool]
}

$manager = $null
$artId = 0
$artKey = $null
$artTries = 0
$artLoaded = $false
$last = $null
$lastWrite = [DateTime]::MinValue
$session = $null
$timeline = $null

# PowerShell 5.1 vede lo stream WinRT come un __ComObject senza interfacce: proprieta' e
# AsStreamForRead si raggiungono per riflessione sui tipi delle interfacce.
$SizeProp = [Windows.Storage.Streams.IRandomAccessStream].GetProperty('Size')
$TypeProp = [Windows.Storage.Streams.IContentTypeProvider].GetProperty('ContentType')
$AsStreamForRead = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@([Windows.Storage.Streams.IInputStream]))

# Copertina in base64 (max 2 MB); $null se non leggibile.
function Read-Art($thumbnail) {
  $stream = Await ($thumbnail.OpenReadAsync()) $T.Stream
  $net = $null
  try {
    if ($SizeProp.GetValue($stream) -gt 2MB) { return $null }
    # es. "image/jpeg,image/jpe,image/jpg"
    $type = ([string]$TypeProp.GetValue($stream)).Split(',')[0].Trim()
    if (-not $type.StartsWith('image/')) { $type = 'image/jpeg' }
    $net = $AsStreamForRead.Invoke($null, @($stream))
    $memory = New-Object System.IO.MemoryStream
    $net.CopyTo($memory)
    if ($memory.Length -eq 0) { return $null }
    return @{ type = $type; data = [Convert]::ToBase64String($memory.ToArray()) }
  } finally {
    if ($null -ne $net) { $net.Dispose() }
  }
}

function Read-State {
  if ($null -eq $script:manager) { $script:manager = Await ($T.Manager::RequestAsync()) $T.Manager }
  $s = $script:manager.GetCurrentSession()
  $script:session = $s
  if ($null -eq $s) { return '{"state":"none"}' }

  $props = Await ($s.TryGetMediaPropertiesAsync()) $T.Properties
  $info = $s.GetPlaybackInfo()
  $tl = $s.GetTimelineProperties()
  $script:timeline = $tl

  $state = switch ([string]$info.PlaybackStatus) {
    'Playing' { 'playing' }
    'Paused' { 'paused' }
    'Changing' { 'paused' }
    default { 'stopped' }
  }

  $key = "$($s.SourceAppUserModelId)|$($props.Title)|$($props.Artist)|$($props.AlbumTitle)"
  if ($key -ne $script:artKey) {
    $script:artKey = $key
    $script:artTries = 0
    $script:artLoaded = $false
  }
  # La copertina a volte arriva dopo il titolo: qualche tentativo per brano.
  if (-not $script:artLoaded -and $null -ne $props.Thumbnail -and $script:artTries -lt 3) {
    $script:artTries++
    try {
      $art = Read-Art $props.Thumbnail
      if ($null -ne $art) {
        $script:artId++
        $script:artLoaded = $true
        Write-Line (@{ art = @{ id = $script:artId; type = $art.type; data = $art.data } } | ConvertTo-Json -Compress)
      }
    } catch { }
  }

  $duration = ($tl.EndTime - $tl.StartTime).TotalSeconds
  $controls = $info.Controls
  $out = [ordered]@{
    state    = $state
    app      = $s.SourceAppUserModelId
    title    = $props.Title
    artist   = $props.Artist
    album    = $props.AlbumTitle
    position = $null
    duration = $null
    updated  = $null
    art_id   = $(if ($script:artLoaded) { $script:artId } else { $null })
    can      = [ordered]@{
      play_pause = [bool]($controls.IsPlayPauseToggleEnabled -or $controls.IsPlayEnabled -or $controls.IsPauseEnabled)
      next       = [bool]$controls.IsNextEnabled
      previous   = [bool]$controls.IsPreviousEnabled
      seek       = [bool]($controls.IsPlaybackPositionEnabled -and $duration -gt 0)
    }
  }
  if ($duration -gt 0) {
    $out.duration = [Math]::Round($duration, 2)
    $out.position = [Math]::Round([Math]::Max(0, ($tl.Position - $tl.StartTime).TotalSeconds), 2)
    $out.updated = $tl.LastUpdatedTime.ToUnixTimeMilliseconds()
  }
  return ($out | ConvertTo-Json -Compress)
}

function Invoke-MediaCommand([string]$line) {
  try { $cmd = $line | ConvertFrom-Json } catch { return }
  $s = $script:session
  if ($null -eq $s -or $null -eq $cmd) { return }
  try {
    switch ([string]$cmd.cmd) {
      'play_pause' { [void](Await ($s.TryTogglePlayPauseAsync()) $T.Bool) }
      'next' { [void](Await ($s.TrySkipNextAsync()) $T.Bool) }
      'previous' { [void](Await ($s.TrySkipPreviousAsync()) $T.Bool) }
      'seek' {
        $seconds = [double]$cmd.position
        if ($seconds -ge 0 -and $null -ne $script:timeline) {
          $ticks = $script:timeline.StartTime.Ticks + [long]($seconds * 10000000)
          [void](Await ($s.TryChangePlaybackPositionAsync($ticks)) $T.Bool)
        }
      }
    }
  } catch { }
  # dopo un comando lo stato nuovo va riletto subito
  $script:last = $null
}

$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), (New-Object System.Text.UTF8Encoding($false)))
$pending = $stdin.ReadLineAsync()

while ($true) {
  try {
    $line = Read-State
  } catch {
    $script:manager = $null
    $script:session = $null
    $line = (@{ state = 'none'; error = $_.Exception.Message } | ConvertTo-Json -Compress)
  }
  $now = [DateTime]::UtcNow
  if ($line -ne $last -or ($now - $lastWrite).TotalMilliseconds -ge $HeartbeatMs) {
    Write-Line $line
    $last = $line
    $lastWrite = $now
  }
  # Dormire a pezzi: i comandi dal server partono subito.
  for ($slept = 0; $slept -lt $IntervalMs; $slept += 25) {
    while ($pending.IsCompleted) {
      $text = $pending.Result
      if ($null -eq $text) { exit 0 }
      Invoke-MediaCommand $text
      $pending = $stdin.ReadLineAsync()
      $slept = $IntervalMs
    }
    Start-Sleep -Milliseconds 25
  }
}
