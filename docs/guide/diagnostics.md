---
title: Diagnostics
---

# Diagnostics

**The health of PortalStone itself**: whether the last scan worked, which log files it read, and
whether you are up to date. Open it when numbers look wrong, and include what it shows in a
[bug report](https://github.com/TillmanBuildsTech/PortalStone/issues).

![The Diagnostics page](../images/screens/diagnostics.webp)

*The database path is hidden in this screenshot.*

## What it shows

**The line under the title:** when the last scan ran, how many log files were checked, an error
badge (*no errors* is what you want), where your history is stored, and the PortalStone and Node
versions.

**Log errors** lists any combat log that could not be read, with the reason and its full path.
PortalStone retries a file whenever it changes. A log with no combat in it, such as an evening spent
crafting in town, is not an error.

**The tiles:**

| Tile | Meaning |
| --- | --- |
| Log files | Combat logs found |
| Installs | World of Warcraft folders being watched |
| Bytes read | How much log data has been read in total |
| Unknown lines | Log lines PortalStone did not recognise. A few hundred is normal |
| Item names cached | Item names fetched, if you configured a source for them |

**Updates:** the installed version, which releases you are offered (stable only, or stable and
pre-releases), when it last checked and whether you are up to date. **Check now** checks
immediately. Tick **Include pre-releases** to be offered betas too; untick it for stable releases
only. The same checkbox is on the update banner.

> The screenshot above is from an older version, which had a *Switch to stable channel* button in
> place of the checkbox.

**Combat logs** starts folded, since it grows long; click it to show the list. It lists each log file: its size, how far it has been read, the log layout PortalStone
matched and how sure it is, the game build, unknown lines and its state (*ok*, *no combat yet* or the
error).

A log read out of its zip has a *zipped* tag next to its name.

## Zipping old combat logs

World of Warcraft starts a new combat log file every time you turn logging on, and never removes
any. A month of evenings is easily a couple of gigabytes. **Log archive**, on this page, zips old
logs to win most of that space back without deleting anything. It is off until you turn it on.

Tick **Zip combat logs older than**, pick 3, 7, 14 or 30 days and press **Save**. PortalStone
starts zipping straight away, with a progress bar that shows which log it is on, how much is done
and roughly how long is left. It works in the background, so you can leave the page. After that it
looks again every hour. A finished log shrinks to about a
twelfth of its size.

- Each log becomes its own zip in `Logs\Archive`, named like the log, so Windows opens it with a
  double-click.
- A log is only zipped once it is past the age you picked, PortalStone has read all of it without an
  error, it is not your newest log, and nothing has written to it for a day.
- The zip is read back in full and checked against the original before the original is removed. If
  anything goes wrong, or another program still has the log open, the original stays.
- PortalStone keeps reading the zips, so your history and stats stay the same, including when an
  update re-reads every log.
- Other tools that read combat logs, such as log uploaders, only see the text files. Upload a log
  before it is old enough to be zipped.

**Restore all as text** unzips every log in the Archive folder back into `Logs` and turns zipping
off.

[← Connect a phone](connect-a-phone.md) · [Troubleshooting →](troubleshooting.md)
