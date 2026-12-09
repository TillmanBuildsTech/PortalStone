# Changelog

Notable changes to PortalStone. Versions follow [semver](https://semver.org). Betas between stable
releases are listed on the [releases page](https://github.com/TillmanBuildsTech/PortalStone/releases)
with their generated notes; this file records each stable release.

## [Unreleased]

## [1.0.0] - 2026-12-09

The first stable release. PortalStone reads the combat log and addon data World of Warcraft already
writes to your PC, keeps the history, and shows it in your browser. Nothing leaves your computer.

### Highlights

- **Sessions**: every play session with damage, healing, kills, deaths, a timeline of where you
  went, boss fights, who you grouped with, and what killed you.
- **Runs**: each dungeon, raid and battleground, compared with your earlier runs of the same place.
- **PvP** and **People**: your player-versus-player record, and everyone you have played with.
- **Dashboards**: your own boards of charts, dragged and resized, with a chosen time window.
- **Tracked**: follow any number an addon saves (gold per character and across accounts, item
  level, played time) over time. Characters can be hidden from every page.
- **Sensor**: the PortalStone in-game addon records spec, gear, professions, lockouts and stats the
  combat log never has, and keeps combat logging on.
- **Connect a phone**: serve the UI to your local network and open it from a QR code.
- **Setup and updates**: a per-user Windows setup wizard, a one-line PowerShell install, and
  one-click self-update that rolls back if the new version will not start. Every download is
  virus-scanned and carries a build provenance attestation.

### Changed since the last beta

- New **Appearance** page: pick a dark colour theme, or upload your own wallpaper and choose how
  much it is darkened behind the text.
- A red dot on **Diagnostics** (and on the menu button) when a newer version is available.
- Run badges (Dungeon, Raid, Battleground) always sit under the run name.
- Deleting a dashboard or removing a card asks first.
- Sensor stats show chances as percentages (7.25%, not 7).
- "Runs in this session" fits the page: 9 columns instead of 14, cards on a phone.
- The app and addon downloads include the MIT license and third-party notices.
