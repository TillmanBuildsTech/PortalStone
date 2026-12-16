"""Render the PortalStone icon set from ../portalstone-icon.svg.

    pip install resvg-py pillow
    python assets/brand/icons/generate.py

16, 24 and 32 px use a simplified gem (no facet lines, heavier strokes) so they stay crisp.
Everything is written beside this script, except the setup wizard's images, which go to
../../../installer (24-bit BMP, which every Inno Setup 6 reads).
"""
import io, os, re, struct
import resvg_py
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, '..', 'portalstone-icon.svg'), encoding='utf-8').read()
src = re.sub(r'<metadata>.*?</metadata>', '', src, flags=re.S)
defs = re.search(r'<defs>.*?</defs>', src, re.S).group(0)
full_body = src.split('</defs>', 1)[1].rsplit('</svg>', 1)[0]
HEX = 'M32 3.5L55.5 16.5V47.5L32 60.5L8.5 47.5V16.5Z'
GLOW = ('<radialGradient id="bgg" cx=".5" cy=".5" r=".7"><stop offset="0" stop-color="#2a1d47"/>'
        '<stop offset="1" stop-color="#0d0b10"/></radialGradient>')


def svg(body, vb='0 0 64 64', extra_defs=''):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" fill="none">'
            f'{defs.replace("</defs>", extra_defs + "</defs>")}{body}</svg>')


def simple(hexw, eyew, ring, dot):
    s = f'<path d="{HEX}" fill="url(#ps-s)" stroke="url(#ps-g)" stroke-width="{hexw}" stroke-linejoin="round"/>'
    s += f'<ellipse cx="32" cy="32" rx="11" ry="17.5" fill="url(#ps-v)" stroke="url(#ps-g)" stroke-width="{eyew}"/>'
    if ring:
        s += '<ellipse cx="32" cy="32" rx="4.6" ry="10.5" stroke="#f4eaff" stroke-opacity=".75" stroke-width="1.6"/>'
    return s + f'<circle cx="32" cy="32" r="{dot}" fill="#fff8e6"/>'


def body_for(px):
    if px <= 20: return simple(5.0, 3.6, False, 3.2)
    if px <= 28: return simple(4.2, 3.0, False, 2.8)
    if px <= 40: return simple(3.4, 2.6, True, 2.4)
    return full_body


def render(s, px):
    data = bytes(resvg_py.svg_to_bytes(svg_string=s, width=px, height=px))
    return Image.open(io.BytesIO(data)).convert('RGBA')


def padded(px, scale):
    """The mark on a dark violet glow, filling `scale` of the square (opaque, for touch/PWA/avatars)."""
    pad = 64 * (1 / scale - 1) / 2
    body = '<rect x="-100" y="-100" width="300" height="300" fill="url(#bgg)"/>' + full_body
    return render(svg(body, f'{-pad} {-pad} {64 + 2 * pad} {64 + 2 * pad}', GLOW), px).convert('RGB')


def write_ico(path, images):
    """Classic ICO: 32-bit BMP entries below 256 px, PNG for 256 (what Windows tools expect)."""
    blobs = []
    for im in images:
        w, h = im.size
        if w >= 256:
            b = io.BytesIO(); im.save(b, 'PNG'); blobs.append(b.getvalue()); continue
        header = struct.pack('<IiiHHIIiiII', 40, w, h * 2, 1, 32, 0, 0, 0, 0, 0, 0)
        px = im.transpose(Image.FLIP_TOP_BOTTOM).tobytes('raw', 'BGRA')
        mask_row = ((w + 31) // 32) * 4
        blobs.append(header + px + b'\0' * (mask_row * h))
    out = struct.pack('<HHH', 0, 1, len(images))
    offset = 6 + 16 * len(images)
    for im, blob in zip(images, blobs):
        w, h = im.size
        out += struct.pack('<BBBBHHII', w % 256, h % 256, 0, 0, 1, 32, len(blob), offset)
        offset += len(blob)
    with open(path, 'wb') as f:
        f.write(out + b''.join(blobs))


def out(name):
    return os.path.join(HERE, name)


pngs = {}
for px in (16, 24, 32, 48, 64, 128, 256, 512, 1024):
    pngs[px] = render(svg(body_for(px)), px)
    pngs[px].save(out(f'portalstone-{px}.png'), optimize=True)
write_ico(out('portalstone.ico'), [pngs[p] for p in (16, 24, 32, 48, 64, 128, 256)])
padded(180, .80).save(out('apple-touch-icon.png'), optimize=True)
render(svg(full_body), 192).save(out('pwa-192.png'), optimize=True)
padded(512, .66).save(out('pwa-maskable-512.png'), optimize=True)  # mark inside the 80% safe circle
padded(400, .82).save(out('avatar-400.png'), optimize=True)
with open(out('portalstone-icon-small.svg'), 'w', encoding='utf-8') as f:
    f.write(svg(simple(4.2, 3.0, False, 2.8)) + '\n')


def wizard_small(px):
    """Top right of every wizard page: the mark on the page's white."""
    pad = 64 * 0.08
    body = '<rect x="-100" y="-100" width="300" height="300" fill="#fff"/>' + full_body
    return render(svg(body, f'{-pad} {-pad} {64 + 2 * pad} {64 + 2 * pad}'), px).convert('RGB')


def wizard_large(w, h):
    """Left panel of the welcome and finish pages: the mark on the dark violet glow."""
    vw = 64 / 0.62  # the mark fills 62% of the width
    vh = vw * h / w
    vb = f'{(64 - vw) / 2} {(64 - vh) / 2 + vh * 0.05} {vw} {vh}'
    body = '<rect x="-200" y="-200" width="500" height="500" fill="url(#bgg)"/>' + full_body
    data = bytes(resvg_py.svg_to_bytes(svg_string=svg(body, vb, GLOW), width=w, height=h))
    return Image.open(io.BytesIO(data)).convert('RGB')


INSTALLER = os.path.join(HERE, '..', '..', '..', 'installer')
for px in (58, 147):
    wizard_small(px).save(os.path.join(INSTALLER, f'wizard-small-{px}.bmp'))
for w, h in ((164, 314), (410, 797)):
    wizard_large(w, h).save(os.path.join(INSTALLER, f'wizard-{w}.bmp'))
