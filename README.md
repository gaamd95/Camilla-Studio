# Camilla Studio

**English** · [Italiano](README.it.md)

[![Latest release](https://img.shields.io/github/v/release/gaamd95/Camilla-Studio?label=release)](https://github.com/gaamd95/Camilla-Studio/releases/latest)
[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)
[![Help me pay for AI on PayPal](https://img.shields.io/badge/%F0%9F%A4%96%20Help%20me%20pay%20for%20AI-PayPal-ffb000?logo=paypal&logoColor=white)](https://paypal.me/AGCREATIONSIT)

A modern web interface for [CamillaDSP](https://github.com/HEnquist/camilladsp) (v4.x),
designed like a digital mixer: a parametric EQ with nodes you drag directly on the
response graph, meters, faders, input and output strips, mixer/routing, the whole pipeline as a
graph, and config and device management. It also works on phones, tablets and iPads.

> Independent project, not affiliated with CamillaDSP or its author Henrik Enquist.

> **Security:** Camilla Studio is designed for your home LAN. Never expose it to the Internet
> (no port forwarding on your router).

> **Like it?** Camilla Studio is free and made in my spare time. If it is useful to you,
> you can [help me pay for AI on PayPal](https://paypal.me/AGCREATIONSIT) 🤖. Thank you!

The interface is available in English and Italian: it follows the browser language and can be changed in System > Preferences.

<p align="center">
  <img src="docs/screenshots/eq.png" alt="Camilla Studio: parametric EQ with draggable nodes on the response graph" width="100%">
</p>

## What's new in 0.12

- **Input strips**: mute, gain and polarity for every input, before the mixer. Mute L to hear or
  measure only R, without touching the mixer.
- **Stereo link**: link two inputs or two outputs as a pair, as on a mixing console: mute, fader
  and matrix crosspoints move together.
- **One mute per output**: the M buttons on Channels, Matrix and Pipeline always show the same state.
- **Native bypass**: bypassing a filter inside an entity switches it off in place; the block keeps
  its cables.

All changes are in the [changelog](CHANGELOG.md).

## Features

- **Parametric EQ on the graph**: drag the nodes to change frequency and gain, mouse wheel for Q; every
  filter type of CamillaDSP (bells, shelves, Linkwitz-Riley crossovers…), individual curves, phase,
  FIR response, undo/redo. Changes are applied live.
- **Listen**: real-time input and output meters with peak indicator and clip counter, Main and Aux faders
  with mute, and what the PC is playing.
- **Channels**: every input and output as a mixer strip, with its EQ, delay, gain and phase at a glance;
  input strips before the mixer; stereo link of any two channels; one mute state shared by every page.
- **Pipeline**: the whole processing chain as a graph, with mixers, filters and cables you can
  move, connect and edit; named entities drawn as frames, filters grouped by kind, bypass in place,
  auto layout, and a list view of the same chain.
- **Filters**: every filter of the config on one page, with search and batch actions (create an
  entity, copy to other channels, duplicate, delete).
- **Matrix**: input/output routing as a table of crosspoints or as draggable cables, with input and
  output mutes.
- **Devices**: sample rate, chunk size, capture and playback devices picked from the list CamillaDSP finds.
- **Config**: save, duplicate, download and switch configs; automatic backups before every overwrite;
  upload FIR coefficient files.
- **System**: Studio can start CamillaDSP hidden and restart it if it stops; two-way sync with the
  system volume (Windows, macOS, Linux with PipeWire/PulseAudio) with a mute-at-startup safety; remote access
  from phones and tablets with a PIN, an allow-list and a QR code; edit lock; autostart; update check.
- **Phone and tablet layouts**: not a shrunk desktop page, but views designed for touch.
- English and Italian interface.

| Channels | Pipeline |
|---|---|
| ![Channels: input and output strips, stereo link](docs/screenshots/channels.png) | ![Pipeline: the processing chain as a graph](docs/screenshots/pipeline.png) |
| **Listen** | **Matrix** |
| ![Listen: meters, faders and now playing](docs/screenshots/listen.png) | ![Matrix: routing table with input and output mutes](docs/screenshots/matrix.png) |
| **Filters** | **Pipeline, list view** |
| ![Filters: every filter of the config](docs/screenshots/filters.png) | ![Pipeline list view](docs/screenshots/pipeline-list.png) |
| **Devices** | **System** |
| ![Devices](docs/screenshots/devices.png) | ![System: status](docs/screenshots/system.png) |

**On the phone**

<p>
  <img src="docs/screenshots/phone-listen.png" alt="Listen on a phone" width="32%">
  <img src="docs/screenshots/phone-eq.png" alt="EQ on a phone" width="32%">
  <img src="docs/screenshots/phone-channels.png" alt="Channels on a phone" width="32%">
</p>

<sub>Screenshots taken with a demo configuration (a 2.1 system plus an aux output, with an 80 Hz
crossover and room correction) against a fake CamillaDSP. They are made with
`node scripts/screenshots.mjs`.</sub>

**Full guide to every page: [docs/guide.md](docs/guide.md).**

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

**Migrating from a manual setup.** If you already run CamillaDSP by hand (a launcher script, a volume sync script, CamillaGUI):
close them (and remove their autostart), **leave the folder as it is** and run `install.ps1` pointing at
that folder (`-InstallDir C:\camilladsp`). The installer makes a safety copy, recognizes the existing config
and statefile (it creates no new config) and sets Studio up to start CamillaDSP itself and sync the Windows
volume in place of your old volume sync script.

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
- macOS: CamillaDSP needs the Microphone permission even to capture from a virtual device such as
  BlackHole. With the autostart, allow it when macOS asks for "Camilla Studio" (this needs the command
  line tools: `xcode-select --install`)
- System volume sync: Linux with PipeWire or PulseAudio (`pactl`), macOS with the command line tools.
  On macOS it is off until you turn it on in System: BlackHole already lowers the audio that goes
  through it with the Mac volume, so the two would add up. Not available on Linux without a sound server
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
From version 0.13 on: **System > Status > Update now**. Studio installs the new version and restarts
by itself, without stopping CamillaDSP (see the [guide](docs/guide.md#system)).

By hand, or from an older version:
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

The user guide, with a screenshot of every page, is in [docs/guide.md](docs/guide.md): Listen,
Channels (input strips, mutes, stereo link), EQ, Matrix, Pipeline (entities, bypass, list view),
Filters, Devices, Config, System, phone and tablet, remote access, edit lock and troubleshooting.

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
feel like it, you can help me pay for AI:

[![Help me pay for AI on PayPal](https://img.shields.io/badge/%F0%9F%A4%96%20Help%20me%20pay%20for%20AI-PayPal-ffb000?logo=paypal&logoColor=white)](https://paypal.me/AGCREATIONSIT)

Bug reports, ideas and a star on GitHub help too.

## License
GPL-3.0, see [LICENSE](LICENSE).
