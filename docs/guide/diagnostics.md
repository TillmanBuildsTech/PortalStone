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

**Combat logs** lists each log file: its size, how far it has been read, the log layout PortalStone
matched and how sure it is, the game build, unknown lines and its state (*ok*, *no combat yet* or the
error).

[← Connect a phone](connect-a-phone.md) · [Troubleshooting →](troubleshooting.md)
