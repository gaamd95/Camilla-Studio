# Roadmap

Goal: make Camilla Studio a **universal** CamillaDSP interface (Windows, Linux, macOS, Raspberry Pi)
with a **visual identity of its own**, and release it publicly on GitHub for anyone who needs it.

Current state: v0.12, in daily use on Windows. Typecheck and full test suite green on Windows and Linux.

---

## Phase 0 — Foundations
- [x] GitHub Actions CI (typecheck, tests, build) on Windows and Linux
- [x] Version aligned to 0.7.0
- [x] `CHANGELOG.md` and automated releases (see `RELEASING.md`)
- [x] First tag `v0.7.0` → first release
- [x] Cleanup: merged `feature/sistema` worktree, `PlaceholderView`, an outdated "coming soon" text, two flaky tests
- [x] Process detection fixed on Linux and macOS (instance lock, adopting an orphaned CamillaDSP)

## Phase 1 — Cross-platform (Linux, macOS, Raspberry Pi)
Already portable: Node/Fastify server, web UI, websocket proxy, CamillaDSP process management,
device editor (Alsa, Pulse, CoreAudio, Jack, File… are already in the model).

To do:
- [x] **System volume, Linux**: PipeWire / PulseAudio through `pactl` (`volumeReaderPulse.ts`), same
  line protocol as the Windows reader; hidden when pactl is missing
- [ ] System volume, Linux without a sound server (typical headless Raspberry Pi): ALSA mixer (`amixer`)
- [ ] System volume, macOS: CoreAudio (small Swift helper, or polling via `osascript`)
- [ ] Now playing, macOS: MediaRemote is closed to third-party apps since 15.4; options are
  per-app AppleScript (Music, Spotify) or a helper like mediaremote-adapter
- [ ] Now playing, Linux: test the MPRIS reader (`playerctl`) on a real machine
- [ ] Test the Linux volume sync on a real machine (Proxmox VM with PipeWire)
- [x] **Autostart**: `systemd --user` service (Linux, `--boot` enables linger), `launchd` LaunchAgent (macOS);
  System > Startup shows the right option for the OS
- [x] **Installer** `install.sh` for Linux/macOS, with the same guarantees as `install.ps1`
  (backup, never overwrite configs, SHA256 check, `--dry-run`, unattended mode).
  Downloads the right CamillaDSP build: linux-amd64, linux-aarch64 (Raspberry Pi), macos-aarch64/amd64
- [x] **Launch script** `start-studio.sh` (equivalent of the `.bat`/`.vbs`)
- [ ] **Tray icon**: Windows only; optional on Linux/macOS. The installable web app (PWA, the manifest
  is already there) can cover "open Studio with one click"
- [ ] **Headless Raspberry Pi** as a first-class setup: Studio on the Pi, controlled from a tablet/phone.
  Revisit the Remote access defaults for this scenario
- [x] Paths and messages: no hard-coded `C:\camilladsp` or "Windows" wording on other OSes
  (default folder `~/camilladsp`; remaining Windows-only texts: firewall help and the tray icon)
- [ ] Test `install.sh`, autostart and launcher on real machines (so far: CI with fakes)
- [ ] macOS back in CI
- [ ] Real hardware testing: a Linux PC, a Mac, a Raspberry Pi 4/5
- [ ] Decide on distribution: Node.js required (as now) or a single executable per OS (Node SEA)

## Phase 2 — Branding and design
The aim is a look with character, one that feels crafted by a person, not the usual generic dashboard.

- [ ] **Name**: "Camilla" refers to CamillaDSP. Before going public: keep it (perhaps asking the
  CamillaDSP author's opinion) or pick a name of our own. Must be settled before the logo
- [ ] **Visual direction**: a moodboard (analog mixing desks, outboard racks, measurement gear,
  vintage or modern audio hardware…), then 2–3 directions side by side and a choice
- [ ] **Identity**: logo and app icon, palette, typography (fonts with personality, tabular figures
  for values), consistent iconography, tone of voice
- [ ] **Components with character**: custom-drawn meters, faders, knobs and EQ nodes
  (the visual heart of the app), not stock controls
- [ ] **Design tokens** (colors, spacing, radii, shadows, motion) in one place, light/dark themes
- [ ] Rolled out view by view: Listen → EQ → Pipeline → Matrix → the rest
- [ ] README material: screenshots, an EQ GIF, a GitHub social preview image

## Phase 3 — Public release
- [x] Revised English README with screenshots, per-OS requirements and installation (Italian README stays);
  user guide with a screenshot of every page in `docs/guide.md` / `docs/guide.it.md`
- [x] `CONTRIBUTING.md`, issue and bug report templates, `SECURITY.md` (local network use only)
- [ ] License: GPL-3.0 already in place, compatible with CamillaDSP
- [x] Git history checked: `noreply` email, no personal data or secrets
- [x] GitHub Releases with notes for every tag (automated)
- [ ] Make the repository public (currently private), with description and topics
- [x] **Donations** (PayPal): `.github/FUNDING.yml` (Buy Me a Coffee, Ko-fi or GitHub Sponsors) → "Sponsor" button
  on GitHub; link in the README and in System > About
- [ ] Announce where CamillaDSP users are (diyAudio thread, Audio Science Review)

## Ideas for later
- Presets and scenes recallable on the fly
- Filter import from REW / AutoEQ
- Measurements and RTA
