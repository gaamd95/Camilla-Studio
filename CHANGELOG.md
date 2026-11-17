# Changelog

All notable changes to Camilla Studio are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning: [SemVer](https://semver.org/).

<!--
How to use: while working, add entries under "Unreleased".
When releasing, rename that section to the version number and date, and open a new empty one
above it. The section text becomes the GitHub release notes.
-->

## [Unreleased]

### Added
- Camilla Studio logo, app icons and favicons; bundled Inter and Bebas Neue fonts (OFL)
- Phone layout for Listen: horizontal meters for any channel count, Main fader docked at the bottom,
  Aux faders in a full-screen sheet
- QR code for each network address in System > Remote access, with connection tips
- Pipeline: Fit / Fill / 1:1 zoom, trackpad pan and pinch zoom, Shift multi-selection with group move
- Mixer: a second mixer can be added; "?" help popovers across the views
- **Linux: system volume sync** with PipeWire or PulseAudio (through `pactl`), both directions,
  same startup mute safety as on Windows

### Changed
- New "console" look: dark violet surfaces, UV details, orange accent, clearer Save and Discard
- Edit lock: views stay readable when locked; a short notice explains why an edit was refused
- EQ graph shows the shape of the EQ only (flat gains from Gain filters and mixers are left out)
- Pipeline auto layout aligns blocks with their incoming cables and avoids crossings
- Applying a different channel count in Devices resizes the mixers to match, listed in the confirmation
- Mouse wheel adjusts values; trackpad scrolling only scrolls
- Volume texts say "system volume" instead of "Windows volume"; the fader badge shows the actual OS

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

[Unreleased]: https://github.com/gaamd95/Camilla-Studio/compare/v0.7.0...HEAD
[0.7.0]: https://github.com/gaamd95/Camilla-Studio/releases/tag/v0.7.0
