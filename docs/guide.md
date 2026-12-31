# Camilla Studio user guide

**English** · [Italiano](guide.it.md) · [Back to the README](../README.md)

This guide walks through every page of Camilla Studio. The screenshots come from the demo
configuration in `scripts/demo/` (a 2.1 system plus an aux output, run against a fake CamillaDSP),
so the names you see (Front L, Front R, Sub, Aux) are only examples.

- [The basics](#the-basics)
- [Listen](#listen)
- [Channels](#channels): strips, input strips, mute, stereo link
- [EQ](#eq)
- [Matrix](#matrix)
- [Pipeline](#pipeline): graph, entities, bypass, list view
- [Filters](#filters)
- [Devices](#devices)
- [Config](#config)
- [System](#system)
- [Phone and tablet](#phone-and-tablet)
- [Access from other devices](#access-from-other-devices)
- [Edit lock](#edit-lock)
- [Troubleshooting](#troubleshooting)

## The basics

- **Changes are live.** Moving a node, a fader or a value is sent to CamillaDSP straight away. It
  stays in memory until you **Save** it on the Config page (the status bar shows when there are
  unsaved changes).
- **Undo / Redo** (the ↶ ↷ buttons, or Ctrl+Z / Ctrl+Y) are available on every page that edits the
  config. A change made of several steps (for example muting a channel that had no Gain yet) is
  always one Undo.
- **Studio only writes standard CamillaDSP configs.** Where Studio needs to remember something
  CamillaDSP has no field for (stereo pairs, filters split by a bypass), it adds a line starting
  with `studio-` to the config's description. The description fields in Studio hide those lines.
  CamillaDSP ignores them, so the same file still works in CamillaGUI or on its own.
- **The sidebar** lists the pages: Listen, Channels, EQ, Matrix, Pipeline, Filters, Devices, Config
  and System. The ☰ button collapses it to icons.

## Listen

![Listen page](screenshots/listen.png)

- **Input and output meters** in real time, with a peak hold line and a clipped-samples counter
  (**Reset** clears it).
- **Volume**: the Main fader and the four Aux faders of CamillaDSP, each with its mute.
- **Now playing** (Windows and Linux): title, artist and cover of what the PC is playing, with
  play/pause, previous, next and the position bar.

## Channels

![Channels page](screenshots/channels.png)

Every input and output is a mixer strip: meter, fader, **M** (mute) and, for outputs, the chain of
processing that belongs to that output (EQ, delay, gain). Click a block in the strip to open it.

### Input strips

The first strips (L, R, …) are the inputs, *before the mixer*. Pressing **M** or moving the fader
on an input creates a Studio Gain filter for it the first time (`in_gain_1`, `in_gain_2`, …) in a
"Camilla Studio input" step at the start of the pipeline.

- Muting an input switches it off everywhere it goes, without touching the mixer: outputs that sum
  L+R keep playing the other side. Unmute and the mixer is exactly as before. Useful during
  calibration, to listen to or measure one side only.
- The same strip gives input gain and polarity (Ø).

### One mute per output

An output can be muted in two places: on its row of the mixer, or on its own Gain filter. The
**M** buttons on Channels, Matrix and Pipeline always show the same state, lit if the output is
muted in either place; the tooltip says where. **Mute** writes to the channel's Gain (created if
missing, so the button is always there); **Unmute** clears both. Mutes on single mixer crosspoints
stay cable mutes and are not channel mutes.

### Stereo link

Any two inputs, or any two outputs, can be linked as a pair, as on a mixing console. Use the
**Stereo…** menu under the channel name and pick the other channel. The other one takes this
channel's gain, polarity and mute.

While linked (the chip shows ⛓ and the partner's name):

- **M**, the strip fader and gain apply to both channels;
- in the Matrix, a crosspoint of the pair moves its twin by the same amount, as the sends of two
  linked channels on a console: L→L with R→R when the outputs are linked too, otherwise L→Out with
  R→Out. A difference between the two (for example a crossfeed of R at −20 dB) is kept;
- EQ and delay stay separate for each channel.

Click the ⛓ chip to unlink. Pairs are stored in the config's description
(`studio-stereo: in 1+2; out 1+2`), so they travel with the file. A pair that refers to a channel
the current device does not have is ignored.

## EQ

![EQ page](screenshots/eq.png)

- Pick **Main** (all outputs) or one output in the tabs at the top.
- Each **node** is a filter: drag it for frequency and gain, use the **mouse wheel** on it for Q
  (**Shift** for fine steps). **Double-click** the graph to add a node; double-click a node to open
  its settings.
- **Single curves** shows each filter's own curve, **Phase** the phase response, **FIR** the response
  of FIR filters (from the coefficient file).
- The chips under the graph are the whole chain that output goes through, in order (input gain,
  mixer, filters…): click one to open it.
- The **Filters** table lists the output's filters with type, frequency, gain and Q. From there you
  can bypass a filter, link it to other outputs (the 🔗 menu, also with right-click), unlink it,
  delete it, drag it to reorder, or rename it by clicking its name. Filters without a node on the
  graph (tilt, graphic EQ, Linkwitz transform, …) are under **Other filters**.

## Matrix

![Matrix page](screenshots/matrix.png)

The mixer: which input goes to which output, and at what level.

- **Table** view: one cell per crosspoint. Click a cell to switch it on or off, use the wheel or click
  the number to type a gain. **MUTE** at the end of a row mutes that output; the **M** buttons above
  the input columns mute an input (the same input strip as on the Channels page).
- **Cables** view: the same routing as cables you drag between inputs and outputs.
- With several mixers in the pipeline, pick the one to edit at the top.

## Pipeline

![Pipeline page: graph view](screenshots/pipeline.png)

The whole processing chain as a graph, from the inputs on the left to the outputs on the right.

- **Blocks** are filters, mixers and processors; **cables** are channels. Drag from a port to connect,
  drag a cable end to move it, drop a cable on a free block to insert it.
- **Click** a block: an EQ opens the EQ window, a single value (gain, delay) can be changed
  directly, wheel included. **Right-click** (or long-press) opens the block settings.
- **+ Block** adds a block; **Auto layout** tidies the graph; **Fit / Fill / 1:1** zoom it; **Snap**
  aligns to a grid; **Group** shows filters of the same kind in a row as one block (crossover + EQ,
  delay and gain…).
- The graph is checked as you edit: while it is incomplete (a cable missing) changes are not sent,
  and the bar says what is missing.

### Entities

An *entity* is a Filter step of CamillaDSP with a name, usually one per channel ("Front L",
"Sub"): it is drawn as a dashed frame with its name on a tab. Click the name to rename it, drag the
tab to move the whole entity. Old configs with one filter per step can be joined with **Merge into
one entity**.

### Bypass

**Bypass** on a block switches it off without taking it out of the pipeline. CamillaDSP can only
bypass whole steps, so to switch off one filter inside an entity Studio splits the step into
`[before] [filter, bypassed] [after]`, with the same channels and name. The block keeps its cables
and its place in the frame and is drawn hatched (R_PEQ_1 in the screenshot). Re-enabling joins the
pieces back into the original step. The cuts are remembered in the config's description
(`studio-split:`), so steps you wrote separately are never joined.

### List view

![Pipeline page: list view](screenshots/pipeline-list.png)

**List view** shows the same chain as cards, top to bottom: one card per step, with its channels,
its filters (grouped by kind, with a mini response curve), **Bypass** and delete. You can drag
cards to reorder them, drag filters between entities, and copy and paste filters. A bypassed piece
has a dashed border.

## Filters

![Filters page](screenshots/filters.png)

Every filter defined in the config, used or not, with its type, main values and the entity it
belongs to.

- **Search** by name or type; the tabs filter by kind (EQ, crossover, delay and gain, FIR, unused).
- Click a name to edit its parameters, rename it or put it in an entity.
- Select several filters with the checkboxes (Shift+click for a range), then **Create entity**,
  **Add to entity**, copy them to other channels, duplicate or delete them. Each action is one
  Undo.
- **+ New filter** creates a filter of any CamillaDSP type.

## Devices

![Devices page](screenshots/devices.png)

Sample rate, chunk size, capture and playback devices, picked from the list CamillaDSP reports (or
typed by hand), plus the advanced options with their CamillaDSP defaults. Changes are a **draft**:
nothing happens until you press **Apply devices**, which reloads CamillaDSP. With CamillaDSP
stopped, the page still lets you fix a config that does not start (for example a device that is
no longer there).

## Config

![Config page](screenshots/config.png)

- **Working config**: the one CamillaDSP is running, with its title and description. **Save** writes
  it to its file, **Save as…** to a new one.
- **Saved configs**: load, duplicate, rename, download or delete the files in the config folder.
  The active one is marked.
- **Backups**: before every overwrite, rename or delete Studio keeps a copy (the last 20 per file),
  which you can restore from the config menu in the status bar.
- **Coefficients**: upload FIR coefficient files (WAV or raw).

## System

![System page](screenshots/system.png)

The page has five tabs (the last one opened is remembered on each device):

| Tab | Contents |
|---|---|
| Status | Studio and CamillaDSP status, logs, start/stop/restart of the managed CamillaDSP, **Unmute**, **Shut down Studio**, update check |
| Volume | System volume sync; confirm changes with **Apply** |
| Remote access | Access from other devices on the network (see below) |
| Startup | Studio startup options (autostart, managed CamillaDSP) |
| Preferences | Language (English or Italian, browser language by default) and start page, for this browser |

- **System volume** (Windows, macOS, Linux with PipeWire/PulseAudio): the master volume of the default
  sound card drives the fader chosen in `studio.yml` (`target`). The scale is linear: 0% = silence,
  just above 0% = `db_min`, 100% = `db_max` (default −60 / 0 dB; limits −80 to +10).
- **Two-way** (on by default): moving the Main fader in Studio also changes the system volume and mute
  (never below 1%, because 0 means silence). Turn it off with the switch or with
  `volume_sync.bidirectional: false` in `studio.yml`.
- **Mute at startup**: until the system volume has been read and sent, the sound stays muted. If it
  stays muted (volume not read, timeout) use **Unmute**.
- **Managed CamillaDSP**: Studio starts CamillaDSP hidden and restarts it if it stops. It keeps running
  when Studio is closed or updated.
- **Updates**: once a day Studio asks GitHub for the latest release (an anonymous request, no personal
  data) and shows whether a new version is out, with a dot on the System menu item. Turn it off with
  the **Check for updates** switch, or start Studio with `STUDIO_NO_UPDATE_CHECK=1`.
- **Update now**: when a new version is out, one click installs it. Studio downloads it from GitHub,
  reinstalls the dependencies only if they changed, prepares the new interface next to the one in
  use, then restarts by itself and the page reloads. CamillaDSP keeps running, so the music does not
  stop. If a step fails, the previous version stays as it was and the details are shown. The button
  is missing (with the reason and the manual steps) when Studio is not a git copy or some of its
  files were changed by hand. Like other changes, it is blocked by the edit lock.

## Phone and tablet

<p>
  <img src="screenshots/phone-listen.png" alt="Listen on a phone" width="32%">
  <img src="screenshots/phone-eq.png" alt="EQ on a phone" width="32%">
  <img src="screenshots/phone-channels.png" alt="Channels on a phone" width="32%">
</p>

On a phone the pages are laid out for touch: tabs at the top, vertical meters you can scroll
sideways, a full-width Main slider and a full-screen player. On an iPhone or iPad, **Share > Add to
Home Screen** in Safari opens Studio full screen like an app.

Gestures:

- **Pinch** to zoom and **two fingers** to pan (graphs, cable matrix, pipeline);
- **double tap** fits the view;
- **long press** = right click (block settings);
- **cables**: tap an output port, then an input port;
- numeric fields have **−/+** buttons to change values without a keyboard.

## Access from other devices

In **System > Remote access** choose a mode: "This PC only" (default), "All devices on the network",
or "Allowed IP addresses only" (a list of IPs or networks, for example `192.168.1.50` or
`192.168.1.0/24`). You can add a PIN (4–12 digits) that remote devices enter once; the PC running
Studio never asks for it. The panel shows the addresses to open (`http://<pc-ip>:5010`) and a QR
code. The choice is saved in `data/state.json`, takes precedence over `bind_address` in `studio.yml`
and applies immediately: Studio only reopens its web listener, without restarting CamillaDSP. These
settings can only be changed from the PC itself.

If your phone cannot connect on Windows, allow Node.js in Windows Firewall (private networks): "Allow
an app through Windows Defender Firewall" > "Change settings" > "Allow another app…" > `node.exe` >
tick "Private". Studio does not modify the firewall.

> Local network only: never expose Studio to the Internet (no port forwarding on your router).

## Edit lock

The padlock in the top bar (shared by all pages and devices, saved in `data/state.json`) blocks any
change to configs, files and the CamillaDSP process, both in the interface and on the server.
Listening, volume and mute stay allowed. Handy on a phone left in the living room.

## Troubleshooting

| Problem | What to do |
|---|---|
| After an update the interface looks old | Reload with **Ctrl+F5** |
| "Port in use" / Studio won't start | Studio runs once per PC: it is already running (notification area icon). Use **Shut down Studio**, or change `port` in `studio.yml` |
| CamillaDSP left running after closing everything | End `camilladsp` in Task Manager (or `pkill camilladsp`) and restart Studio |
| Sound muted at startup | System > Status: check the volume read, then **Unmute** |
| Phone or tablet can't connect | Check the mode in Remote access and the firewall (see above) |
| Something else is wrong | Look at the logs in `data/` (`studio.log`, `camilladsp.log`) or in System > Status |
| `npm` does not respond in PowerShell | Use `npm.cmd` |
