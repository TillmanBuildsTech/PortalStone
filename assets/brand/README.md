# PortalStone brand

Original artwork: a cut stone holding a portal, gold over arcane violet, matching the UI's
Warcraft-style skin (`--accent` gold, `--raid` violet). No imported or third-party game art.

| File | Use |
| --- | --- |
| `portalstone-icon.svg` | App icon, favicon, avatar (64×64 viewBox, reads down to 16px) |
| `portalstone-lockup.svg` | Icon + wordmark for dark backgrounds |
| `portalstone-lockup-light.svg` | Icon + wordmark for light backgrounds |
| `download-app.svg`, `download-addon.svg` | The README's download buttons (their text uses an installed serif font) |

The wordmark is set in Cinzel (SIL Open Font License) and converted to outlines, so the SVGs need
no font installed. The local web UI draws the same mark inline (`brandMark` in
`packages/agent/src/ui/shell.ts`) and uses it as its favicon.
