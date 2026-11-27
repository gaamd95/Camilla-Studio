# Contributing

Thanks for your interest in Camilla Studio! Issues and pull requests are welcome. Keep in mind
that this is a hobby project maintained in my spare time, so replies and reviews may take a
while. For bigger changes, please open an issue first so we can agree on the approach before
you put work into it.

## Setup

You need [Node.js](https://nodejs.org) 22.18 or newer (CI uses 24) and Git. A running
CamillaDSP 4.x with the websocket enabled is useful for trying things out, but not needed for
the tests.

```sh
npm ci              # install dependencies
cp studio.example.yml studio.yml   # then edit the paths (on Windows: copy)
npm run dev         # server + Vite dev server with hot reload
npm test            # run the tests (vitest)
npm run typecheck   # TypeScript check
npm run build       # production build (what start-studio uses)
```

### Trying the interface without audio

`scripts/demo-camilla.mjs` is a fake CamillaDSP: it speaks enough of the websocket protocol for
Studio (config in memory, `SetConfigJson`, `SetConfigValue`, `Reload`, volume, faders, simulated
levels) and never opens an audio device. Copy `scripts/demo/demo.yml` into a scratch `configs`
folder, point a statefile at it, then:

```sh
node scripts/demo-camilla.mjs -p 1240 -s <scratch>/statefile.yml
```

In `studio.yml` set `camilla_port: 1240`, `camilladsp.manage: false` and the folders to the
scratch folder. Keep a single Studio tab open per demo: two tabs overwrite each other's values.

Screenshots for the README and the guide: with the demo running, `node scripts/screenshots.mjs
--url http://127.0.0.1:<studio port>` drives a headless Chrome and writes `docs/screenshots/*.png`
(`--only eq,phone-listen` for a few). It replaces "now playing" and the PC's addresses with made-up
values, so nothing personal ends up in the images.

CI runs typecheck, tests and build on Windows and Linux for every push and pull request.
Please make sure they pass locally first.

## Project layout

- `server/` - Node/Fastify server: CamillaDSP websocket proxy, config files, remote access,
  managed CamillaDSP process, volume sync (`server/services/`)
- `src/` - React/Vite frontend, one folder per area (`eq/`, `mixer/`, `pipeline/`, `views/`...)
- `src/i18n/en/` - English translations of the UI strings
- `test/` - vitest tests, mirroring the areas above
- `scripts/`, `install.*`, `start-studio.*` - installers, autostart and launch scripts

## Conventions

- **English** for commits, pull requests, `CHANGELOG.md` and docs. (Code comments are often in
  Italian; that's fine, no need to translate them.)
- **Changelog:** add every user-facing change to `CHANGELOG.md` under `## [Unreleased]`, in the
  right section (Added, Changed, Fixed, Removed), following
  [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
- **Two READMEs:** `README.md` (English) and `README.it.md` (Italian) must stay in sync. If you
  change user-facing docs in one, update the other too (if you don't speak Italian, say so in
  the PR and I'll take care of it).
- **UI strings:** the source strings are Italian and act as keys: `t("Salva")`. Every key needs
  an English translation in `src/i18n/en/*.ts`. `test/i18n.test.ts` fails if a `t("...")` has
  no English entry. Server messages work the same way with `server/i18n-en.ts`.
- **Tests:** new features and bug fixes should come with vitest tests where it makes sense.
- Keep pull requests focused: one feature or fix per PR is much easier to review.

By contributing you agree that your contributions are licensed under the project's license,
GPL-3.0-or-later.
