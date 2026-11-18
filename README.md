# Camilla Studio

**English** · [Italiano](README.it.md)

A modern web interface for [CamillaDSP](https://github.com/HEnquist/camilladsp) (v4.x),
designed like a digital mixer: a parametric EQ with nodes you drag directly on the
response graph, meters, faders, mixer/routing, and config and device management.
It also works on tablets/iPads.

> Independent project, not affiliated with CamillaDSP or its author Henrik Enquist.

> **Security:** Camilla Studio is designed for your home LAN. Never expose it to the Internet
> (no port forwarding on your router).

> Status: **v0.9**, ready for daily use: listening (meters and faders), channels, EQ, matrix, block pipeline,
> devices, config management and the System section (managed CamillaDSP, two-way system volume).

The interface is available in English and Italian: it follows the browser language and can be changed in System > Preferences.

<p align="center">
  <img src="docs/screenshots/eq.png" alt="Camilla Studio: parametric EQ with draggable nodes on the response graph" width="100%">
</p>

## Features

- **Parametric EQ on the graph**: drag the nodes to change frequency and gain, mouse wheel for Q; every
  filter type of CamillaDSP (bells, shelves, Linkwitz-Riley crossovers…), individual curves, phase,
  FIR response, undo/redo. Changes are applied live.
- **Listen**: real-time input and output meters with peak indicator and clip counter, Main and Aux faders
  with mute.
- **Channels**: every input and output as a mixer strip, with its EQ, delay, gain and phase at a glance.
- **Block pipeline**: the whole processing chain as a graph, with mixers, filters and cables you can
  move, connect and edit; Fit / Fill / 1:1 zoom, trackpad pan and pinch.
- **Matrix**: input/output routing as a table of crosspoints or as draggable cables.
- **Devices**: sample rate, chunk size, capture and playback devices picked from the list CamillaDSP finds.
- **Config**: save, duplicate, download and switch configs; automatic backups before every overwrite;
  upload FIR coefficient files.
- **System**: Studio can start CamillaDSP hidden and restart it if it stops; two-way sync with the
  system volume (Windows, Linux with PipeWire/PulseAudio) with a mute-at-startup safety; remote access
  from phones and tablets with a PIN, an allow-list and a QR code; edit lock; autostart.
- **Phone and tablet layouts**: not a shrunk desktop page, but views designed for touch.
- English and Italian interface.

| Listen | Block pipeline |
|---|---|
| ![Listen view: meters and faders](docs/screenshots/listen.png) | ![Pipeline view: the processing chain as a graph](docs/screenshots/pipeline.png) |
| **Channels** | **Devices** |
| ![Channels view: mixer strips](docs/screenshots/channels.png) | ![Devices view](docs/screenshots/devices.png) |
| **Config** | **System** |
| ![Config view: saved configs and backups](docs/screenshots/config.png) | ![System view: status](docs/screenshots/system.png) |

**On the phone**

![Listen, EQ and Channels on a phone](docs/screenshots/phone.png)

<sub>Screenshots taken with a demo configuration (a 2.1 system with an 80 Hz crossover and room correction).</sub>

## Requirements
- Windows, with [Node.js](https://nodejs.org) 22.18 or newer (24+ recommended); the installer can install it via winget.
  Linux, Raspberry Pi and macOS: preview, see below
- CamillaDSP 4.x with the websocket enabled (the installer downloads and configures it, or use your own)
- Git

## Quick install
From a fresh copy of the repository:
```bat
git clone https://github.com/gaamd95/Camilla-Studio.git
cd Camilla-Studio
powershell -ExecutionPolicy Bypass -File install.ps1
```
(or double-click `install.bat`). The installer, step by step and with confirmations:
checks Node.js; prepares the CamillaDSP folder (default `C:\camilladsp`; if it already exists
it first makes a copy in `C:\camilladsp_backup_<date>` and never overwrites your config, coeffs
or statefile); downloads CamillaDSP 4.1.3 from the official GitHub release (shows the URL and
size, verifies the SHA256 when available); creates `configs\`, `coeffs\` and `statefile.yml`
(everything muted at -30 dB); lets you pick the audio devices (Wasapi/Asio) and generates a
minimal config validated with `camilladsp --check`; writes `studio.yml` (CamillaDSP managed by
Studio, volume sync enabled); runs `npm ci` and `npm run build`; offers autostart and an
immediate start. It is safe to re-run. Log in `data\install.log`.

Useful options:
- `-DryRun` (or `-WhatIf`): shows what it would do without changing anything
- `-Unattended`: no questions (with `-Yes` it accepts the download); parameters:
  `-InstallDir -CamillaVersion -CaptureType -CaptureDevice -PlaybackType -PlaybackDevice
  -SampleRate -ChannelsIn -ChannelsOut -ChunkSize -Autostart -StartNow -InstallNode`
- `-Lang it|en`: language of the messages (default: Windows language)
- `-CamillaZip <file.zip>`: offline install; `-SkipDownload`: `camilladsp.exe` is already there
- `-NoDeviceScan`: don't list devices (enter them by hand)

**Migrating from a manual setup.** If you already use `AvviaCamillaDSP.bat` + `volume_sync.py` + CamillaGUI:
close them (and remove their autostart), **leave the folder as it is** and run `install.ps1` pointing at
that folder (`-InstallDir C:\camilladsp`). The installer makes a safety copy, recognizes the existing config
and statefile (it creates no new config) and sets Studio up to start CamillaDSP itself and sync the Windows
volume in place of `volume_sync.py`.

- **Which config is used.** The installer looks for configs in the statefile (`config_path`), in the
  CamillaDSP folder itself and in `configs\`: `.yml`, `.yaml` and files without an extension that
  contain a `devices:` section. If it finds more than one, it lists them and asks which one to use,
  proposing the one in the statefile (with `-Unattended` it takes that one, otherwise the first in the
  list). It then checks that the config's capture and playback devices exist on this PC: if one is
  missing (for example an ASIO driver from another PC), it warns you and offers to pick another device
  (only the `device:` line changes, after a `.bak` copy) or to generate a new minimal config. It also
  runs `camilladsp --check` on the chosen config. The choice is saved in `statefile.yml`
  (`config_path`); mute, volume and everything else in the statefile stay as they were.
- **Changing it later.** Pick another config in Studio > Config: CamillaDSP loads it and saves it in
  the statefile, so it is also the one used at the next start.
- **Files without an extension.** CamillaGUI saves configs with exactly the name you type (for example
  `myconfig` instead of `myconfig.yml`). The installer finds them anyway and offers to add `.yml`
  (with `-Unattended` it only warns, it does not rename anything).
- **Old autostart.** If CamillaGUI, a volume sync script or a CamillaDSP `.bat` launcher still start
  at sign-in (Startup folder or Run registry keys), the summary warns you: remove them by hand. The
  installer never changes them.

### Linux, Raspberry Pi and macOS (preview)
> Written and tested in CI, **not yet tried on real hardware**: feedback is welcome.

```sh
git clone https://github.com/gaamd95/Camilla-Studio.git
cd Camilla-Studio
./install.sh
```
Same steps and guarantees as `install.ps1` (backup, never overwrites configs, SHA256 check, safe
re-runs, log in `data/install.log`). The CamillaDSP folder defaults to `~/camilladsp`; the right
CamillaDSP build is downloaded for the machine (linux-amd64, linux-aarch64 for a 64-bit Raspberry Pi,
linux-armv7, macos-aarch64/amd64). Device types: Alsa, Pulse (PipeWire) or Jack on Linux,
CoreAudio on macOS. Node.js 22.18+ must be installed first (distribution packages are often too old:
see [nodejs.org](https://nodejs.org/en/download), or `brew install node` on macOS).

Options: `--dry-run`, `--unattended` (`--yes` accepts the download), `--dir`, `--camilla-version`,
`--camilla-archive <file.tar.gz>` (offline), `--skip-download`, `--capture-type/--capture-device`,
`--playback-type/--playback-device`, `--samplerate`, `--channels-in/--channels-out`, `--chunksize`,
`--no-device-scan`, `--autostart`, `--boot`, `--start-now`, `--lang it|en` (`--help` lists them all).

- Start: `./start-studio.sh` (in the terminal) or `./start-studio.sh --background`
- Autostart: `sh scripts/install-autostart.sh` (a systemd user service on Linux, a LaunchAgent on
  macOS); add `--boot` on a headless Raspberry Pi to start at boot without logging in.
  Remove it with `sh scripts/uninstall-autostart.sh`
- System volume sync: Linux with PipeWire or PulseAudio (`pactl`). Not available yet on macOS or
  on Linux without a sound server
- The notification area icon is Windows only

## Manual install
```bat
git clone https://github.com/gaamd95/Camilla-Studio.git
cd Camilla-Studio
copy studio.example.yml studio.yml
rem edit studio.yml with your paths
npm.cmd ci
npm.cmd run build
```
CamillaDSP must be running with the websocket enabled (e.g. `camilladsp.exe -p 1234 -a 127.0.0.1 ...`),
or set `camilladsp.manage: true` in `studio.yml` so Studio starts it.

## Running
```bat
start-studio.bat
```
It opens http://localhost:5010 by itself (change the port in `studio.yml`).

**Autostart:** `powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1`
(option `-OpenBrowser`); remove it with `scripts\uninstall-autostart.ps1`.

**Desktop shortcut:** `powershell -ExecutionPolicy Bypass -File scripts\install-desktop-shortcut.ps1`
(option `-StartMenu` to add it to the Start menu too; `-Remove` takes it away). Double-click it to
reopen Studio after closing it: it starts Studio if it is not running, then opens the browser. The
installer offers it at the end.

**Notification area icon:** double-click opens Studio; the menu lets you sync the volume,
restart CamillaDSP or quit.

## Updating
```bat
git pull
npm.cmd ci
npm.cmd run build
```

## Uninstalling
- Autostart: `scripts\uninstall-autostart.ps1`; desktop shortcut: `scripts\install-desktop-shortcut.ps1 -Remove`; then "Spegni Studio" (Shut down Studio) from the System view.
- Delete the repository folder (it also holds `studio.yml` and `data\`).
- The CamillaDSP folder (`C:\camilladsp`) and its `_backup_*` copies are never touched by the
  installer: delete them by hand only if you no longer need them.
- Node.js, if you installed it with winget: `winget uninstall OpenJS.NodeJS.LTS`.

## User guide

### Sidebar
| Item | Purpose |
|---|---|
| Ascolto (Listen) | Real-time meters and faders |
| Canali (Channels) | Inputs and outputs: names, gain, mute, phase |
| EQ | Parametric equalizer on the response graph |
| Matrice (Matrix) | Input/output routing: **Table** view (crosspoints) or **Cables** view (draggable connections) |
| Pipeline | The block-based processing chain |
| Dispositivi (Devices) | Audio devices, sample rate, buffer |
| Config | Saving, backups and switching configuration |
| Sistema (System) | Status, system volume, remote access, startup, preferences |

### Pipeline
- **Left click** on a block: if it contains an EQ the EQ window opens; single-value filters
  (gain, delay...) are edited directly, mouse wheel included.
- **Right click**: block settings.
- **Press and hold** and drag: move the block.
- **+ Block** adds a block; **cables** connect blocks to each other; **multichannel** blocks are possible.
- **Snap** aligns blocks to the grid. **List view**: the same chain as a list.

### EQ
- Each **node** is a filter: drag it on the graph for frequency and gain.
- **Wheel** on a node: changes Q. **Shift** + wheel or drag: fine adjustment.
- **Double click** on the graph: adds a node; double click on a node: opens its settings.
- **Main** acts on all outputs; each **output** has its own EQ.

### Config
- **Save** writes the active configuration; a **backup** is made before overwriting (in `data/backups`).
- The **config menu** in the status bar lets you switch configuration and restore a backup.

### Devices
Changes are a **draft**: nothing changes until you press **Apply** (CamillaDSP is reloaded).

### System
The view is split into five sub-tabs (the last one opened is remembered on each device):

| Tab | Contents |
|---|---|
| Stato (Status) | Studio and CamillaDSP status, logs, start/stop/restart of managed CamillaDSP, **Togli mute** (Unmute), **Spegni Studio** (Shut down Studio) |
| Volume | Windows volume sync; confirm changes with **Apply** |
| Accesso remoto (Remote access) | Access from other devices on the network (see below) |
| Avvio (Startup) | Studio startup options |
| Preferenze (Preferences) | Preferences for this interface, including the **language** (English or Italian, browser language by default) and the **start page** (per browser, default Channels); confirm with **Apply** |

- **Windows volume**: the master volume of the default sound card drives the fader chosen in `studio.yml`
  (`target`). The scale is linear: 0% = silence, just above 0% = `db_min`, 100% = `db_max`
  (default -60 / 0 dB; limits from -80 to +10).
- **Two-way** (on by default): moving the Main fader in Studio also changes Windows volume and mute
  (never below 1%, because 0 means silence). Turn it off with the switch or with
  `volume_sync.bidirectional: false` in `studio.yml`.
- **Mute at startup**: until the Windows volume has been read and sent, the sound stays muted.
  If it stays muted (volume not read, timeout) use **Togli mute** (Unmute).
- **Managed CamillaDSP**: Studio starts `camilladsp.exe` hidden and restarts it if it dies.
- **Updates**: once a day Studio asks GitHub for the latest release (an anonymous request, no personal
  data) and the **Aggiornamenti** (Updates) panel in Stato (Status) shows whether a new version is out,
  with a dot on the System menu item. Turn it off with the **Controlla gli aggiornamenti** (Check for
  updates) switch, or start Studio with the environment variable `STUDIO_NO_UPDATE_CHECK=1`.

### Access from other devices (phone, tablet)
In **System > Remote access** choose a mode: "This PC only" (default), "All devices on the network",
or "Allowed IP addresses only" (a list of IPs or networks, for example `192.168.1.50` or
`192.168.1.0/24`). You can add a PIN (4-12 digits) that remote devices enter once; the PC running Studio
never asks for it. The panel shows the addresses to open (`http://<pc-ip>:5010`). The choice is saved in
`data/state.json`, takes precedence over `bind_address` in `studio.yml` and applies immediately: Studio
only closes and reopens the HTTP listener on the same port, without restarting CamillaDSP or the volume
sync. Settings can only be changed from the PC itself.

If your phone cannot connect, allow Node.js in Windows Firewall (private networks): "Allow an app through
Windows Defender Firewall" > "Change settings" > "Allow another app..." > `node.exe` > tick "Private".
Studio does not modify the firewall. Remember: local network only, never the Internet.

### Tablet and iPad
The interface is touch-friendly. For a full-screen look use **Share > Add to Home Screen** (Safari).
Gestures:
- **Pinch** to zoom and **two fingers** to pan the view (graphs, cable matrix, pipeline)
- **Double tap**: fit the view to the area
- **Long press** = right click (block settings)
- **Cables**: tap an output port, then an input port to connect them
- Numeric fields have **-/+** buttons to adjust values without a keyboard

### Edit lock
The padlock in the top bar (global for all pages and devices, saved in `data/state.json`) blocks any change
to config, files and the CamillaDSP process, both from the interface and on the server (commands rejected,
REST routes answer 423). Listening, volume and mute remain allowed.

### Troubleshooting
| Problem | What to do |
|---|---|
| After an update the interface looks old | Reload with **Ctrl+F5** |
| "Port in use" / won't start | Studio is single-instance: it is already running (notification area icon); use "Spegni Studio" (Shut down Studio) or change `port` in `studio.yml` |
| Orphaned CamillaDSP (process left after closing) | End `camilladsp.exe` in Task Manager and restart Studio |
| Sound muted at startup | System view: check the volume read, then **Togli mute** (Unmute) |
| Phone/tablet can't connect | Check the mode in Remote access and Windows Firewall (see above) |
| Something is wrong | Check the logs in `data/` (`studio.log`, `camilladsp.log`) or from the System view |
| `npm` does not respond in PowerShell | Use `npm.cmd` |

## Development
```bat
npm.cmd run dev    rem backend (auto-restart) + Vite on http://localhost:5173
npm.cmd test       rem Vitest tests
npm.cmd run build  rem type check + build into dist/
npm.cmd start      rem run the server on the build
```
- `server/`: Node + Fastify backend (TypeScript run directly by Node): serves `dist/`,
  exposes `/api/health` and `/api/settings`, and bridges the `/ws` websocket to CamillaDSP
  (one dedicated connection per browser).
- `src/`: React + TypeScript interface (Vite).
- `test/`: Vitest tests.

Camilla Studio can coexist with the official CamillaGUI: it neither modifies nor replaces it.

## Support the project
Camilla Studio is free and open source, made in my spare time. If it is useful to you and you
feel like it, you can buy me a coffee on [PayPal](https://paypal.me/AGCREATIONSIT). Bug reports,
ideas and a star on GitHub help too.

## License
GPL-3.0, see [LICENSE](LICENSE).
