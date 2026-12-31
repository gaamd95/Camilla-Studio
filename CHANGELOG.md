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

- **System volume sync on macOS.** The Mac's volume keys and mute can move CamillaDSP's Main fader, and
  the other way round, as on Windows and Linux. It needs the command line tools
  (`xcode-select --install`) and is off by default: BlackHole already applies the Mac volume to the
  audio that goes through it.

### Fixed

- **macOS: with the autostart on, CamillaDSP only recorded silence.** macOS denied the Microphone
  permission without asking, because the Node.js from nodejs.org is not allowed to request it. The
  autostart now starts Studio through a small "Camilla Studio" app that can: allow the request the
  first time. It needs the command line tools (`xcode-select --install`).
- **macOS: turning on the autostart again could leave Studio stopped.** With Studio already running
  as a service, `install-autostart.sh --now` failed with "Bootstrap failed: 5: Input/output error":
  it now waits for the old one to quit.

## [0.14.0] - 2026-11-29

### Added

- **Import EQ from REW** (#16). An "Import EQ" button on the EQ page, the Channels page and in the
  block EQ window (Pipeline graph and list) reads the filter file saved by Room EQ Wizard: the
  CamillaDSP YAML that REW writes, or its "filter settings" text. Pick the file, drop it or paste
  it, check the preview (filter list and curve), then choose the outputs: the filters go into a new
  named entity (e.g. "REW Out 1"), or into the existing one with the same name, adding to its
  filters or replacing them. Inside a block EQ window they go into that block. Two exports with the
  same filter names never clash, filters that are off in REW come in bypassed, REW's preamp can
  come in as a gain, and lines that can't be imported are listed. One change, one Undo.
- **Channels: an EQ block opens its own EQ window** (#17). Clicking a channel's EQ block opens the
  same block EQ window as the Pipeline: only that block's filters, with graph, draggable nodes,
  table, add, bypass, Undo and Import EQ. The header lists every output the block affects.
  Closing it brings you back to Channels where you were.

## [0.13.1] - 2026-11-29

### Fixed

- **Bypassing filters inside an entity no longer breaks it apart** (#15). Bypassing one filter
  (or several, even every other one) used to split the entity into loose blocks in the Pipeline
  graph and into separate cards in the list. Now the entity stays one block and one card. The
  block shows how many of its filters are bypassed (for example "7 filters · 3 bypassed"), and its
  curve leaves them out. The block panel marks each bypassed filter. In the list, a card with
  bypassed pieces keeps its editable name, has no "Merge" button (merging would change the sound),
  and its Bypass button turns off the whole entity in one step.
  A filter added to such an entity is always created active, even next to a bypassed filter.
  Removing a bypassed filter no longer leaves an empty step behind. Changing the channels of the
  card keeps the entity together.

## [0.13.0] - 2026-11-28

### Added

- **Update now** in System > Status: when a new version is out, one click installs it. Studio moves
  its git copy to the release tag, reinstalls the dependencies only if `package-lock.json` changed,
  builds the interface into `dist.next` and swaps it in (the one in use is never broken), then
  restarts by itself and the page reloads. CamillaDSP keeps running, so the music does not stop. If
  a step fails, Studio goes back to the previous version and shows what went wrong. Under systemd
  or launchd the service restarts Studio; otherwise it is relaunched like the autostart. The button
  is replaced by the manual steps (and the reason) when Studio is not a git copy or has local
  changes; the edit lock blocks it.

## [0.12.0] - 2026-11-28

### Added

- **Input strips** (#13): every input (L, R, …) can be muted, inverted and given a gain before the
  mixer. Studio adds one Gain per input in a "Camilla Studio input" step at the start of the
  pipeline, created on first use, so muting an input leaves the mixer exactly as it was (outputs that
  sum L+R simply carry the other side). Inputs row on the Channels page, M buttons on the input
  columns of the Matrix table and on the graph input nodes.
- **Stereo link** (#14): any two inputs or any two outputs can be linked as a pair, as on a mixing
  console. While linked, mute and the strip fader apply to both, and a matrix crosspoint moves its
  twin by the same amount (L→L with R→R; with only the inputs linked, L→Out with R→Out), so any
  difference between them, such as a crossfeed, is kept. Linking copies gain, polarity and mute from
  the channel you link from. Pairs are stored in
  the config's description (a `studio-stereo:` line, hidden from the description fields), so they
  travel with the file.

### Changed

- **One mute per output** (#12): the M buttons on Channels, Matrix and Graph now show the same state.
  An output counts as muted if it is muted on its mixer row or on its own Gain; the tooltip says
  where. Mute writes to the channel's Gain (created if missing, so the button is always there), and
  Unmute clears both in one Undo. Mutes on single crosspoints stay cable mutes.
- **Native bypass of a single filter** (#11): bypassing a filter inside an entity no longer takes it
  out of the pipeline. Its step is split into `[before] [filter, bypassed] [after]` with the same
  channels and name, so CamillaDSP switches it off and the block keeps its cables and its place in
  the entity frame; a bypassed group stays a group. Re-enabling joins the pieces back into the
  identical step. The cuts are remembered in a hidden `studio-split:` line of the config description,
  so steps you wrote separately are never merged. Filters bypassed by older versions are still
  recognised and re-enabled.
- **Docs**: new user guide with a screenshot of every page (`docs/guide.md`, Italian in
  `docs/guide.it.md`); the README has the new screenshots, a "what's new" section and the donation
  link at the top. Screenshots are made with `node scripts/screenshots.mjs` against the demo.

### Fixed

- Graph auto layout: a block fed by only some ports of the previous one (e.g. a gain on the two subs after
  a filter on all outputs) was centred on the whole previous block, so it sat in the middle of the other
  cables and they crossed. Blocks now line up with the ports they are actually connected to, so the
  cables stay straight and apart.
- Graph on tablets: in the box of an opened block, the "⋯" and "×" buttons stuck out of its header and
  each filter's "⋯" covered the filter name (the touch rule made every button 44 px tall). They now stay
  small inside the box, which is enlarged with the canvas anyway, and the filters are a bit wider.

## [0.11.1] - 2026-11-20

### Fixed

- Graph auto layout: outputs could come out in the wrong order (e.g. 1, 3, 2, 4) when the outputs are fed
  from different columns, for example a filter on all outputs followed by one on the subs only. They are
  now always stacked in channel order, each still as close as possible to its cable. The same rule is
  enforced as a final step for inputs and outputs, whatever the shape of the pipeline (with or without
  entities): channel 1 at the top, then 2, 3, ...

## [0.11.0] - 2026-11-20

### Fixed

- Graph: Undo now also undoes cable changes made while the graph is incomplete (e.g. a cable removed by
  mistake): before, the button stayed disabled until the graph was valid again.
- EQ page and block EQ window: filters without a point to drag on the graph (tilt, graphic equalizer,
  5-point PEQ, free biquad, Linkwitz transform, general notch, DiffEq) could not be edited there at all;
  they now have their full form in an "Other filters" section under the graph.
- EQ: filters created on the EQ page (`eq_...`) had no link / disconnect icons. They now have them; when
  linked or disconnected they are renamed `peq_...` and become ordinary filters, so Studio no longer
  takes them for bypassed or puts them back in its own EQ step.
- Graph: a one-filter delay / gain block opened an intermediate box with the filter inside, to be clicked
  again. It now behaves like a plain block: a click selects it and the mouse wheel over it changes the
  value live, a click on the value types it, a right-click opens the filter's settings. In that box (blocks with several filters)
  the list of channels stays on one line instead of wrapping over the graph.
- Graph: a block created with "+ Block" is always free; it no longer joins the entity whose frame happens
  to be in the middle of the view (a right-click inside a frame still adds it to that entity).

- Windows: "Quit (leave CamillaDSP running)" and updates now really leave CamillaDSP running. Studio
  started it as an attached child process, and Windows ended it together with Studio, so the audio
  stopped for a few seconds until the next Studio started it again.

### Added

- Pipeline list: each filter can be dragged onto another card (moves it; with Ctrl it is connected there
  too), connected to another entity from its link icon, or copied and then pasted in another card,
  connected (same filter) or as an independent copy with a new name.
- EQ page: the panel of the selected filter (under the EQ response) has the connect, disconnect and
  delete icons next to Bypass, like the table rows.
- Graph: drag an entity by its name tab to move it with everything inside; a click on the tab still opens
  its window.
- EQ page and block EQ window: click a filter's name (selected-filter panel, "Other filters") to rename
  it; the new name is used everywhere the filter appears, and Ctrl+Z undoes it.
- Graph: each output has an "M" button that mutes it (the output row of the last mixer); lit red when
  muted, click again to unmute.
- Graph mini-matrix (mixer node): slightly larger cells and text, and an "M" mute button at the end of
  each output row.
- Matrix page: the output mute is now a real "MUTE" button like the one in the Listen view (grey when
  off, solid red when on), both in the Table and in the Cables view.
- Mixer gains (Matrix page cells and inspector, graph mixer cells and cable editor): the mouse wheel now
  sends each step to CamillaDSP right away instead of once after the wheel stops; sends do not pile up
  (only the latest is sent) and a whole wheel movement is one undo step.
- Block EQ window: a "+ Filter" button picks the type (bell, shelves, high/low-pass, notch, tilt) and
  creates the filter inside the block, without having to double-click on the graph.
- Number fields (filter forms, EQ panel and table): after a click in the field, the mouse wheel changes
  the value by one step (Shift: a tenth) and you hear it right away; a whole wheel movement is one undo
  step. Typing and Enter work as before. Before, the value was applied only when leaving the field.
  This includes the gain and delay fields of the graph's side panel and of the Channels page.
- EQ: "Disconnect" on a filter that acts on several outputs asks whether to disconnect it from the channel
  being shown only (the entity is split so the other channels keep exactly the same processing) or from
  all channels.
- Graph: a cable can be grabbed anywhere along it, not only at its ports: the nearest end comes off and
  follows the pointer (dropped on a free filter, the filter goes in the middle); a click still selects it.
- A single filter is shown as a block of its kind too (mini curve for crossover and EQ, summary for delay
  and gain, FIR), named after the filter, in the graph and in the Pipeline list.
- `scripts/demo/evo16.yml`: a test config modelled on an Audient EVO 16 (3-way stereo + 2 subs, 7 filters
  per output, shared crossovers, a "Subs" entity on both subs and a "Main out" entity on all outputs).

### Changed

- Graph auto layout: each entity is laid out as one solid block (its blocks on one row, centred), frames
  never overlap; columns are centred on what they connect to (inputs and mixer in the middle of the
  entities they feed, a "Main out" entity in the middle of what it receives) and the outputs are stacked
  centred on the block that feeds them.

## [0.10.0] - 2026-11-20

### Fixed

- "CamillaDSP won't start" banner: CamillaDSP's colour codes no longer show up as garbage
  (`[38;5;196mERROR`), and for an invalid config the banner now shows the actual reason (for example
  `unknown variant 'S32' … at line 2 column 3`), which CamillaDSP writes on the line after
  "Invalid config file!".
- Devices page while CamillaDSP is stopped: the device name field is full width instead of cutting the
  name, and the page no longer resets every few seconds while CamillaDSP keeps retrying (it lost the
  cursor and what you had typed).

### Added

- Devices page while CamillaDSP is stopped: when an ASIO driver is missing, the drivers CamillaDSP found
  on the PC are offered in a list above the name field.
- "CamillaDSP won't start" banner: a device that exists but does not accept the config's sample format,
  sample rate or channel count is now reported as such, instead of "not available on this PC".
- Grouped blocks (#4): consecutive filters of the same kind on the same channels are shown as one
  block, in the Pipeline list and in the graph: "Crossover + EQ" with a mini curve, "Delay and gain" or
  FIR with a short summary. Only a view: the config keeps its steps. "Ungroup" shows the filters one by
  one, "Put back" regroups them.
- Block EQ window: "EQ" on a block opens an EQ limited to its filters (curve, draggable nodes, table);
  double-click adds a filter inside the block.
- Graph: clicking a delay/gain or FIR group opens it in place, with the filters in a row; a click on a
  block selects it and a click on its number types the value.
- EQ table: type, frequency, gain and Q are edited directly in the rows, with a Bypass button per row;
  drag a row by its handle to change the filter order (one undo step).
- Every defined filter is visible and reusable, also the unused ones; removing the last use of a filter
  shows a notice with Undo.
- Entities (#8): a Filter step is an entity with a name (its `description`, so CamillaGUI sees the same
  name), its channels and its filters in order, shown in automatic sub-groups (Crossover + EQ, Delay and
  gain, FIR). Nothing is stored outside the config.
- Pipeline list: vertical cards in execution order instead of the horizontal "snake". Each entity card
  has an editable name, a fixed row of channel chips coloured like the graph cables (click to connect or
  disconnect, "all" = every channel) and its sub-groups with the mini curve.
- "Merge into one entity": consecutive steps on the same channels (older configs with one step per
  filter) become a single step with the same processing; "Merge all" does it for the whole pipeline.
  One undo step.
- Filters page in the sidebar (#8, also covers #3), replacing the Filters panel: every defined filter
  with kind, main values and where it is used; search, filter by kind and "+ New filter"; multi-select
  (Shift+click for a range) with batch actions: create entity, add to entity, copy to channels
  (independent copies renamed `L_63` → `FR_63`, or linked), duplicate, delete. Each action is one undo
  step.
- Graph: a dashed frame with the entity name around the blocks of each entity. Click the name for a
  window with name, channels, bypass and "Delete entity"; a filter created from the palette inside a
  frame joins that entity, at the point of the chain where you clicked.
- Pipeline list: the main value of delay, gain, limiter and loudness filters can be clicked and typed in
  the filter rows, as in the graph blocks.
- Bypass for a single filter inside an entity (CamillaDSP only bypasses whole steps): Studio takes the
  filter out of the step and keeps a reminder in its description, so Enable puts it back in its place.
  Available in the EQ page and block EQ window (Bypass on every row), in the Pipeline list (pause button,
  bypassed filters shown in their card with Enable), in the Filters page and in the graph block panel.
- EQ filter table: next to Bypass, icons to connect the filter to an entity ("Connect to": an existing
  entity or a new one; also with a right-click on the row), to disconnect it (it stays defined, in
  Filters) and to delete it.
- EQ: the output tabs of the channels the selected filter acts on light up; the block EQ window shows the
  same as a row of indicators.
- Graph: drag a cable onto a free filter block (its free input or output port, or the block itself) and
  the block is inserted in the middle of the cable. Dragging from a port that already has a cable now
  picks up that cable instead of starting a new (invalid) one.
- `scripts/demo-camilla.mjs`: a fake CamillaDSP to try the interface without audio (see CONTRIBUTING).

### Changed

- Graph: the mouse wheel changes a block value or a mixer cell only after you clicked it; otherwise it
  zooms, so zooming out no longer nudges a value by accident.
- EQ node panel and table: units go in the label or inside the field, so fields line up.
- Graph: editing the graph no longer splits entities into one step per filter; blocks of the same
  entity compile back into one step with its name.

## [0.9.3] - 2026-11-19

### Added

- Now playing: tap the cover or the title to open a full-screen player (a centred window on larger
  screens): large cover on a blurred background taken from it, title, artist and album, progress with
  elapsed and remaining time (draggable when the playing app allows seeking), large transport buttons
  and the Main volume with Mute and Aux. Close it with the grip, by swiping down, with Esc or by
  tapping outside.
- Phone: the Camilla Studio logo next to the menu reloads the app (handy in the home-screen app,
  which has no reload button).

### Changed

- New phone layout. On top, the logo, the section tabs and the edit lock as floating glass
  controls; right below, two small tiles on every page: the CamillaDSP state (tap it for the details:
  capture rate, buffer, DSP load, version) and the active config, which opens the config menu.
  Nothing sits next to the home indicator any more, and the connection dot that duplicated the state
  is gone (the state itself says "Not connected" or "CamillaDSP won't start").
- Phone, Listen view: level meters are vertical, mixer style, filling the card and scrolling
  sideways when there are more channels than fit; below them one card holds the track playing and the
  Main volume, with a full-width slider aligned with the text, and Mute and Aux side by side. The
  Aux button says how many Aux faders are muted instead of showing a red dot.
- Listen is the default start page (it was Channels).

### Fixed

- iPhone home-screen app: the page now reaches the bottom of the screen (iOS 26+ made the web app
  one status bar shorter than the screen, leaving an empty band at the bottom), and the controls at
  the top sit below the blur iOS 27 applies under the status bar, so they are sharp.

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

[Unreleased]: https://github.com/gaamd95/Camilla-Studio/compare/v0.14.0...HEAD
[0.14.0]: https://github.com/gaamd95/Camilla-Studio/compare/v0.13.1...v0.14.0
[0.13.1]: https://github.com/gaamd95/Camilla-Studio/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/gaamd95/Camilla-Studio/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/gaamd95/Camilla-Studio/compare/v0.11.1...v0.12.0
[0.11.1]: https://github.com/gaamd95/Camilla-Studio/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/gaamd95/Camilla-Studio/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/gaamd95/Camilla-Studio/compare/v0.9.3...v0.10.0
[0.9.3]: https://github.com/gaamd95/Camilla-Studio/compare/v0.9.2...v0.9.3
[0.9.2]: https://github.com/gaamd95/Camilla-Studio/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/gaamd95/Camilla-Studio/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/gaamd95/Camilla-Studio/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/gaamd95/Camilla-Studio/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/gaamd95/Camilla-Studio/releases/tag/v0.7.0
