# Releasing PortalStone

How a build gets a version, reaches GitHub, and then reaches the services already running on
people's machines. Three moving parts: a stamped version, a CI-published release, and the in-app
updater.

## Cutting a release

Nothing is tagged by hand. Pushing to a branch publishes:

| push to | publishes | marked |
| --- | --- | --- |
| `main`, when the downloads would change | `<next>-beta.<n>` | prerelease |
| `release/<x.y.z>` | `x.y.z` | full release |

**Beta:** merge to `main`. A beta is published only when something that goes into the downloads has
changed since the last release: app or addon source (including the addon's README, which ships in its
zip), the build scripts, or `package.json` and the lockfile. Changes to docs, tests or the workflow
alone publish nothing. The list is `DIST_INPUTS` in `scripts/lib/next-version.mjs`.

**Stable:** branch from the commit you want to ship, usually a beta you have tried, and push it:

    git fetch origin
    git push origin v0.1.0-beta.4^{commit}:refs/heads/release/0.1.0

The branch name is the version. Each version is released once: a later push to the same branch fails
at the version step. For a fix to a shipped version, branch `release/0.1.1` from `release/0.1.0`,
commit the fix there and push, then bring the fix back to `main`.

### Cutting 1.0.0 (and any stable)

1. Move the notes for the release in `CHANGELOG.md` under a `## [x.y.z] - <date>` heading and merge
   to `main`. CI checks that the version in `package.json` has a section.
2. Let the resulting `x.y.z-beta.<n>` build publish, install it, and try it.
3. Push that commit as `release/x.y.z` (as above). The stable release's notes open with its
   `CHANGELOG.md` section (`scripts/changelog-notes.mjs`), followed by GitHub's generated notes.
4. A stable build defaults to the stable update channel, so stable users are not offered later
   betas. The README's download buttons switch to it and stop following betas.

## What the workflow does

`.github/workflows/release.yml`:

1. runs `npm run typecheck` and `npm test` as a gate (which includes the addon's Lua syntax and
   runtime tests),
2. picks the version (`scripts/next-version.mjs`),
3. builds, and zips the contents of `dist/portalstone/` into `portalstone-<version>.zip`
   (+ a `.sha256`),
4. packages the addon separately into `PortalStone-addon-<version>.zip` (+ a `.sha256`),
5. publishes the GitHub Release, which creates the `v<version>` tag, with all four assets and
   auto-generated notes.

Pull requests run steps 1, 3 and 4 and keep the zips as a `downloads` artifact on the run.

## Versioning

Versions are [semver](https://semver.org). The next beta is based on the `version` in `package.json`,
moved past anything already released as stable: after `0.1.0` ships, betas become `0.1.1-beta.1`
with nothing to edit. To head for `0.2.0` or `1.0.0` instead, set that in `package.json`.

`scripts/build-release.mjs` bakes the version into the bundle through an esbuild `define`.
`packages/core/src/version.ts` reads it, falling back to `0.0.0-dev` for a `tsx` run from source
(which is never offered an update).

## The addon download

The in-game addon (`PortalStone`) ships as its own release asset, because it installs somewhere
the app never touches — the game's `Interface\AddOns`, not Program Files — and a player may want it
without running the service, or vice versa.

    npm run addon:package      # → dist/PortalStone-addon-<version>.zip (+ .sha256)

The zip holds a single `PortalStone/` folder (the layout WoW expects) with the release version
stamped into the `.toc`'s `## Version:` line, so the in-game addon list matches the download. The
addon source keeps its own placeholder version; only the packaged copy is pinned. The version is
resolved by `scripts/lib/version.mjs` — the same resolver the app build uses — so the two downloads
in a release always carry the same number.

A player installs it by unzipping into `World of Warcraft\_<flavor>_\Interface\AddOns` and running
`/reload`. (On your own machine, `npm run addon:install` copies it straight in from source instead.)
The app does not update the addon: it is read-only toward the game folder, so a new addon version is
a manual re-download, same as any other WoW addon.

## The addon on CurseForge

The addon is also published on CurseForge, under **its own version**: the `## Version:` line of
`addons/PortalStone/PortalStone.toc`, not the app's release number. Players then see an update only
when the addon itself changed. (The GitHub download keeps the app's number, as above.)

To ship a new addon version:

1. Bump `## Version:` in `PortalStone.toc`.
2. Add a `## [x.y.z]` section for it to `addons/PortalStone/CHANGELOG.md`. CurseForge requires a
   changelog with every file, and a test fails without one.
3. When the client patch changes, update `## Interface:` (Forever 1.60.1 is `16001`). The upload
   looks the game version up from that number.

The `curseforge` job in `release.yml` runs on every push to `main` or `release/**`, after the same
gates as a release. If the `addon-v<version>` tag does not exist yet it runs
`scripts/curseforge-upload.mjs`, which packages the addon (`npm run addon:package -- --own-version`
gives `dist/PortalStone-<version>.zip`, a `PortalStone/` folder at the zip root) and uploads it
with that changelog. It then tags the commit `addon-v<version>`, so the version is uploaded once.
A version with `alpha` or `beta` in it goes up as that release type.

It needs, in the repository settings under **Secrets and variables → Actions**:

- the secret `CURSEFORGE_API_TOKEN`, made at <https://authors.curseforge.com/#/settings/api-tokens>
- the variable `CURSEFORGE_PROJECT_ID`, the number on the project page's "About Project" panel

Without them the job notes that it skipped and passes. To check what would be sent:
`node scripts/curseforge-upload.mjs --dry`.

The project page text lives in `addons/curseforge/DESCRIPTION.md` and the 400×400 avatar in
`addons/curseforge/avatar-400.png`. CurseForge does not read them from the repository: paste and
upload them by hand when they change.

## How updates reach users

A running service checks the public releases API
(`https://api.github.com/repos/TillmanBuildsTech/PortalStone/releases`) at startup and every six
hours — anonymous, no identity attached. When a newer release exists on the user's **channel**, a
banner appears under the header:

- **beta** (default for a beta build): offers prereleases *and* stable — a beta tester still gets a newer stable.
- **stable** (default for a stable build): offers full releases only.

The channel is the **Include pre-releases** checkbox (ticked is beta), on the update banner and on the
**diagnostics** page, which also shows the installed version and a "check now" button. It is remembered
in the database (`meta` key `update.channel`).

### One-click apply

"Update & restart" works only for an installed copy (setup writes `install.json` beside the bundle;
its absence means a zip or dev run, which the banner points at the release page). On click the app:

1. downloads `portalstone-<version>.zip` to `<data>\staging\<version>\`,
2. verifies it against the published `.sha256` (a release without one is refused),
3. extracts it with the bundled Windows `tar`,
4. launches `updater.mjs` **detached from the staging copy** and returns the HTTP response.

`scripts/updater.mjs` then:

1. runs the new build with `--selfcheck`, which serves the pages from a copy of the user's database.
   If that fails, nothing installed is touched.
2. backs up the database (`portalstone.db.pre-update`, beside it) and the install folder,
3. copies the new files over the old, `portalstone.mjs` last (`service.yaml` and `install.json` are
   not shipped, so they stay),
4. ends the app, which `PortalStone.exe` (or serv, on older installs) starts again,
5. waits up to five minutes for the new version to answer for 30 seconds straight. If it does not,
   the previous files are put back and the service restarted.

`<data>` is `%LOCALAPPDATA%\PortalStone`, or `%ProgramData%\PortalStone` on older service installs. A
failure is recorded in `<data>\update-result.json`, shown in the app with a "Try again" button, and
detailed in `<data>\logs\updater.log`. The database backup
is not restored automatically.

Keep these true when changing any of it:

- The updater that runs is the one in the **new** release, launched by the **old** service, so its
  `--name`, `--target` and `--from` arguments must stay compatible.
- Schema changes must stay additive, because a rollback runs the old build on the migrated database.
- The updater does not call `serv` and does not rename the install folder (Windows refuses while it
  is a working directory).
- The update zip never carries `PortalStone.exe` or `runtime\node.exe`: both are in use during an
  update. A new launcher or Node.js reaches users only when they run setup again.

CI's `windows-smoke` job runs before anything is published: it installs the real build over a
stand-in app (`npm run smoke`), then builds the setup wizard (`npm run installer`, from
`installer/`) and installs, runs and uninstalls it (`scripts/smoke-installer.ps1`).

The `virus-scan` job then scans the files to be published, and the app unpacked, with Microsoft
Defender (`scripts/scan-release.ps1`). The README's virus scan badge reads this job by name. The scan
first has to report the harmless EICAR test file, so a scanner that is switched off cannot pass. A
detection stops the release; if it is a false positive,
[submit the file to Microsoft](https://www.microsoft.com/wdsi/filesubmission) and re-run once the
definitions are updated.

The publish job signs a build provenance attestation for every zip and the setup file before
creating the release.

The publish job then copies the setup file and the addon, without their versions, onto a release
tagged `downloads`, which the README's buttons link to. Betas update it until the first stable
release; after that only stable releases do.

`install.ps1`, the README's one-line install, is served straight from `main`: a change to it
reaches users when it is merged, without a release.

## Non-Windows

The apply path is Windows/`serv`-specific, matching the installer. Other platforms still get the
check and the banner but update the way they were installed (there is no `install.json`, so apply is
refused).
