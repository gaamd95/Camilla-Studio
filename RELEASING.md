# Releasing

## Version numbers (SemVer: `MAJOR.MINOR.PATCH`)
- **PATCH** (0.7.0 → 0.7.1): bug fixes only, nothing new
- **MINOR** (0.7.1 → 0.8.0): new features, nothing to change for people who update
- **MAJOR** (0.x → 1.0.0): the first "stable" version, then changes that break something
  (e.g. a different `studio.yml` format)

While on 0.x, things are expected to change. **1.0.0** can be the public release with the new
branding and cross-platform support.

Test versions: `0.8.0-beta.1`, `0.8.0-rc.1` → shown on GitHub as "pre-release", not as the latest version.

## While working
Every change that matters to users goes into `CHANGELOG.md` under `## [Unreleased]`
(sections: Added, Changed, Fixed, Removed).

## Publishing a release
1. CI green on `main` (**Actions** tab on GitHub).
2. In `CHANGELOG.md`: rename `## [Unreleased]` to `## [0.8.0] - YYYY-MM-DD`, add a new empty
   `## [Unreleased]` section above it, update the links at the bottom.
3. Bump the version and tag:
   ```bat
   npm.cmd version 0.8.0 --no-git-tag-version
   git commit -am "Release 0.8.0"
   git tag -a v0.8.0 -m "Camilla Studio 0.8.0"
   git push origin main v0.8.0
   ```
4. The **Release** workflow checks that the tag matches `package.json`, runs typecheck, tests and
   build, and publishes the release with the notes taken from the CHANGELOG. It appears under **Releases**.

If something goes wrong before publishing, fix it, delete the tag
(`git tag -d v0.8.0` and `git push origin :v0.8.0`) and create it again. A release that has already
been published and downloaded is never reused: ship the next version (0.8.1) instead.
