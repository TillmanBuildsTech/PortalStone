# Releasing PortalStone

How a build gets a version, reaches GitHub, and then reaches the services already running on
people's machines. Three moving parts: a stamped version, a CI-published release, and the in-app
updater.

## Cutting a release

Nothing is tagged by hand. Pushing to a branch publishes:

| push to | publishes | marked |
| --- | --- | --- |
| `master`, when the downloads would change | `<next>-beta.<n>` | prerelease |
| `release/<x.y.z>` | `x.y.z` | full release |

**Beta:** merge to `master`. A beta is published only when something that goes into the downloads has
changed since the last release: app or addon source (including the addon's README, which ships in its
zip), the build scripts, or `package.json` and the lockfile. Changes to docs, tests or the workflow
alone publish nothing. The list is `DIST_INPUTS` in `scripts/lib/next-version.mjs`.

**Stable:** branch from the commit you want to ship, usually a beta you have tried, and push it:

    git fetch origin
    git push origin v0.1.0-beta.4^{commit}:refs/heads/release/0.1.0

The branch name is the version. Each version is released once: a later push to the same branch fails
at the version step. For a fix to a shipped version, branch `release/0.1.1` from `release/0.1.0`,
commit the fix there and push, then bring the fix back to `master`.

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

## How updates reach users

A running service checks the public releases API
(`https://api.github.com/repos/TillmanBuildsTech/PortalStone/releases`) at startup and every six
hours — anonymous, no identity attached. When a newer release exists on the user's **channel**, a
banner appears under the header:

- **beta** (default for a beta build): offers prereleases *and* stable — a beta tester still gets a newer stable.
- **stable** (default for a stable build): offers full releases only.

The channel is remembered in the database (`meta` key `update.channel`) and switched from the
**diagnostics** page, which also shows the installed version and a "check now" button.

### One-click apply

"Update & restart" works only for an installed service (the installer writes `install.json` beside
the bundle; its absence means a zip or dev run, which the banner points at the release page). On
click the service, as LocalSystem:

1. downloads `portalstone-<version>.zip` to `%ProgramData%\PortalStone\staging\<version>\`,
2. verifies it against the published `.sha256`,
3. extracts it with the bundled Windows `tar`,
4. launches `updater.mjs` **detached from the staging copy** and returns the HTTP response.

`scripts/updater.mjs` then `serv stop`s the service, moves the install folder aside to `.bak`,
copies the new build in (carrying `service.yaml` and `install.json` forward), and `serv start`s it.
On any failure it restores the `.bak` and restarts the old build, so a bad swap can't leave the
machine with no service. The banner polls `/api/update` throughout and reloads when the new build
answers. Updater activity is logged to `%ProgramData%\PortalStone\logs\updater.log`.

## Non-Windows

The apply path is Windows/`serv`-specific, matching the installer. Other platforms still get the
check and the banner but update the way they were installed (there is no `install.json`, so apply is
refused).
