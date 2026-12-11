# PortalStone brand

Original artwork: a cut stone holding a portal, gold over arcane violet, matching the UI's
Warcraft-style skin (`--accent` gold, `--raid` violet). No imported or third-party game art.

| File | Use |
| --- | --- |
| `portalstone-icon.svg` | App icon, favicon, avatar (64×64 viewBox, reads down to 16px) |
| `portalstone-lockup.svg` | Icon + wordmark for dark backgrounds |
| `portalstone-lockup-light.svg` | Icon + wordmark for light backgrounds |
| `icons/` | Rendered icon set, see below |
| `download-app.svg`, `download-addon.svg` | The README's download buttons (their text uses an installed serif font) |

The wordmark is set in Cinzel (SIL Open Font License) and converted to outlines, so the SVGs need
no font installed. The local web UI draws the same mark inline (`brandMark` in
`packages/agent/src/ui/shell.ts`) and uses it as its favicon.

## Icon set (`icons/`)

Rendered from `portalstone-icon.svg` by `icons/generate.py` (`pip install resvg-py pillow`, then
`python assets/brand/icons/generate.py`). Re-run it after changing the SVG. At 16, 24 and 32 px the
mark is redrawn simpler (no facet lines, heavier gold edges, see `portalstone-icon-small.svg`) so it
stays crisp.

| File | Use |
| --- | --- |
| `portalstone-{16…1024}.png` | Transparent PNGs at 16, 24, 32, 48, 64, 128, 256, 512 and 1024 px |
| `portalstone.ico` | Windows icon, 16 to 256 px: the web UI's favicon, `PortalStone.exe` and the installer |
| `apple-touch-icon.png` | 180 px, on the dark violet backdrop (iOS home screen) |
| `pwa-192.png`, `portalstone-512.png` | Web app manifest icons |
| `pwa-maskable-512.png` | Maskable manifest icon (mark inside the safe zone) |
| `avatar-400.png` | 400 px square avatar, for project pages such as CurseForge |
