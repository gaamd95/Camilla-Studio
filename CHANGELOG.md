# Changelog

All notable changes to Camilla Studio are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning: [SemVer](https://semver.org/).

<!--
How to use: while working, add entries under "Unreleased".
When releasing, rename that section to the version number and date, and open a new empty one
above it. The section text becomes the GitHub release notes.
-->

## [Unreleased]

### Changed

- Now playing on phones is a compact mini player, like the bar of music apps: one row with a small
  cover, title and artist (scrolling when too long) and smaller buttons, and the progress as a thin
  line along the bottom edge.

## [0.9.2] - 2026-11-19

### Added

- Windows: "Camilla Studio" desktop shortcut with the app icon, to reopen Studio after closing it
  (starts it if it is not running, then opens the browser). The installer offers it at the end, or
  run `scripts\install-desktop-shortcut.ps1` (`-StartMenu`, `-Remove`). The autostart shortcut
  now shows the app icon too.

### Fixed

- Now playing on phones and narrow panels: the title no longer hides under the cover art. Title and
  artist take the whole top row; a shorter progress bar and the buttons share the bottom row. The
  cover is a fixed square matching the two rows, the same in every browser (Safari included).
- Now playing: a title or artist line too long for the space scrolls to the end and back every few
  seconds instead of being cut off (it stays still, with an ellipsis, when the system asks for
  reduced motion).

## [0.9.1] - 2026-11-18

### Fixed

- Now playing: the cover art is as tall as the title and progress bar next to it, so the strip
  lines up at the top and bottom instead of the text sticking out past the cover.

## [0.9.0] - 2026-11-18

### Fixed

- Installers (`install.ps1`, `install.sh`) migrating a manual setup no longer pick a wrong config
  without asking: they look for configs in the statefile, in the CamillaDSP folder and in `configs`
  (`.yml`, `.yaml` and extensionless files saved by CamillaGUI, with an offer to add `.yml`), ask
  which one to use when there are several (default: the statefile one), warn when the config's audio
  device is not present on this computer and offer to pick another one or generate a new config, run
  `camilladsp --check` on existing configs too, and save the chosen config in the statefile
  `config_path` (mute and volume are kept). The summary also warns about CamillaGUI, volume sync or
  CamillaDSP launchers that still start automatically (they are never changed). On Windows the device
  picker was skipped by mistake and now appears again (#2).
- Managed CamillaDSP no longer goes back to an old config after a restart: the active config now
  comes from the statefile, and a config path left at the end of `camilladsp.args` is only used
  when the statefile has none. System > Startup shows which config will load at the next start (#5).
- Remote access no longer shows link-local 169.254.x.x addresses as phone/tablet links, and lists
  home-network addresses first, virtual adapters last (#6).
- Pipeline list view: step headers stay on one line (long channel lists are shortened, full list in
  the tooltip) and steps are centred vertically on each row (#7).
- When the managed CamillaDSP exits right after starting, Studio now says why in plain language
  (capture/playback device not available, e.g. an ASIO driver that is not on this PC; missing
  coefficient file; config file missing or invalid; port already in use), with the original log
  line, in a banner next to "Not connected", in System and on the Devices page (#2).
- Devices can be fixed while CamillaDSP is stopped: the Devices page shows a form that changes the
  capture/playback device type and name directly in the active config file (backup first, the rest
  of the YAML untouched) and then restarts the managed CamillaDSP. Device names can be typed by
  hand; the last lists read from CamillaDSP are offered as suggestions (#2).
- Configs saved without a file extension (as CamillaGUI does) are now listed on the Config page,
  flagged "saved without extension", and shown as active when the statefile points to one. They can
  be loaded and downloaded, and "Rename to .yml" renames the file and updates the statefile (and
  CamillaDSP, if it is running) to the new name (#2).

### Added

- **Now playing** in the Listen view: cover art, title, artist and album of the track playing on
  the Studio PC, with previous / play-pause / next and a draggable progress bar. Shown at the
  bottom of the Volume panel, and above the Main fader on phones; hidden when nothing is playing.
  Works on Windows (System Media Transport Controls: Spotify, Apple Music, TIDAL, browsers…) and
  on Linux through MPRIS with `playerctl` (preview). Not available on macOS yet.
- Pipeline list view: a cable with arrows links the steps in order, zig-zagging from the end of
  one row to the start of the next, so the signal flow reads at a glance.
- Update check: System > Status shows when a new Camilla Studio release is available on GitHub, with a link to
  the release notes and how to update; a dot on the System menu item flags it. Checked once a day, no personal
  data sent; turn it off with the switch or `STUDIO_NO_UPDATE_CHECK=1`.

## [0.8.0] - 2026-11-18

Windows is the supported platform. Linux, Raspberry Pi and macOS support is a **preview**: it is
covered by automated tests but has not been tried on real hardware yet.

### Added
- Camilla Studio logo, app icons and favicons; bundled Inter and Bebas Neue fonts (OFL)
- Phone layout for Listen: horizontal meters for any channel count, Main fader docked at the bottom,
  Aux faders in a full-screen sheet
- QR code for each network address in System > Remote access, with connection tips
- Pipeline: Fit / Fill / 1:1 zoom, trackpad pan and pinch zoom, Shift multi-selection with group move
- Mixer: a second mixer can be added; "?" help popovers across the views
- **Linux: system volume sync** with PipeWire or PulseAudio (through `pactl`), both directions,
  same startup mute safety as on Windows
- **Linux and macOS installer** `install.sh`: same steps and guarantees as `install.ps1`, downloads
  the right CamillaDSP build (linux-amd64, linux-aarch64, linux-armv7, macos-aarch64/amd64) and
  verifies its SHA256
- `start-studio.sh` launcher (foreground or `--background`)
- Autostart on Linux (systemd user service, optional start at boot for a headless Raspberry Pi) and
  macOS (LaunchAgent); System > Startup shows the right instructions for the OS

### Changed
- New "console" look: dark violet surfaces, UV details, orange accent, clearer Save and Discard
- Edit lock: views stay readable when locked; a short notice explains why an edit was refused
- EQ graph shows the shape of the EQ only (flat gains from Gain filters and mixers are left out)
- Pipeline auto layout aligns blocks with their incoming cables and avoids crossings
- Applying a different channel count in Devices resizes the mixers to match, listed in the confirmation
- Mouse wheel adjusts values; trackpad scrolling only scrolls
- Volume texts say "system volume" instead of "Windows volume"; the fader badge shows the actual OS
- Default CamillaDSP folder is `~/camilladsp` on Linux and macOS (still `C:\camilladsp` on Windows),
  also when Studio falls back to `studio.example.yml`

### Fixed
- Collapsed sidebar on tablets: menu labels no longer overflow
- Pipeline: ports in error pulse red again (a duplicate animation turned them orange)

## [0.7.0] - 2026-11-16

First published version. In daily use on Windows with CamillaDSP 4.x.

### Features
- **Listen**: meters down to -100 dB, faders, clip counter
- **Channels**: mixer-style strips with names, gain, mute, phase and delay
- **Parametric EQ** with draggable nodes on the response graph, FIR curves, phase,
  undo/redo, a Main view acting on all outputs
- **Matrix**: Table view and Cables view
- **Pipeline** as a node graph with cables, multichannel blocks, snap and lock, plus a list view;
  the full CamillaDSP 4 catalog of filters and processors
- **Devices**: changes as a draft, per-type fields, validation, explicit Apply
- **Config**: save with automatic backup, switch config and restore backups from the status bar
- **System**: managed CamillaDSP (hidden start, restart on crash), Windows volume synced in both
  directions, muted at startup until synced, logs
- **Remote access** from phones and tablets with a PIN and an allow-list of addresses
- Global edit lock, selectable start page, Discard button
- UI optimized for tablets and iPad (touch gestures)
- Italian and English
- Windows installer (`install.ps1`) that downloads and configures CamillaDSP, tray icon, autostart

[Unreleased]: https://github.com/gaamd95/Camilla-Studio/compare/v0.9.2...HEAD
[0.9.2]: https://github.com/gaamd95/Camilla-Studio/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/gaamd95/Camilla-Studio/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/gaamd95/Camilla-Studio/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/gaamd95/Camilla-Studio/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/gaamd95/Camilla-Studio/releases/tag/v0.7.0
