---
title: Troubleshooting
---

# Troubleshooting

| Problem | What to do |
| --- | --- |
| The page does not load | Open **PortalStone** from the desktop or the Start menu. If it still fails, check `%LOCALAPPDATA%\PortalStone\logs\portalstone.log` |
| The wrong game folder was chosen | Run setup again and pick the right one |
| No sessions | Check that combat logging was on while you played: type `/psense` in game |
| Sensor page is empty | Check **PortalStone Sensor** is enabled in the AddOns list, then `/reload` |
| Gear, gold or talents are out of date | The game writes them only when you log out, exit or `/reload` |
| Numbers look wrong or a log failed | Open [Diagnostics](diagnostics.md) and include what it shows in a [bug report](https://github.com/TillmanBuildsTech/PortalStone/issues) |

## Your data

Your history is one file: `%LOCALAPPDATA%\PortalStone\portalstone.db`. Copy it to back it up.
PortalStone never writes inside your game folder, and never uploads your history. It only goes online
to check GitHub for new versions and, if you set one up, to fetch item names.

## Removing it

Uninstall **PortalStone** from Windows Settings, then delete `Interface\AddOns\PortalStone`. To erase
your history too, delete `%LOCALAPPDATA%\PortalStone`.

[← Diagnostics](diagnostics.md) · [Home](../index.md)
