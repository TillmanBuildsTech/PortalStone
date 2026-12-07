/**
 * A QR code rendered as a self-contained inline SVG — no <img>, no canvas, no network. The encoder
 * (qrcode-generator, zero runtime deps) is bundled into the release, so nothing is fetched to draw
 * one. Dark modules are drawn black on a white tile: scanners expect that polarity, and the white
 * tile gives the contrast a phone camera needs against the app's dark frame.
 */
import qrcode from 'qrcode-generator';

export interface QrOptions {
  /** Rendered pixel size (width = height). The SVG scales crisply, so this is only the on-page box. */
  size?: number;
  /** Quiet-zone width in modules around the code. The spec minimum is 4; below that, scanners fail. */
  margin?: number;
}

/**
 * `text` as a QR code SVG. Byte mode, error-correction level M, smallest version that fits (type 0
 * auto-sizes). The path is one filled square per dark module, with `crispEdges` so no module blurs.
 */
export function qrSvg(text: string, opts: QrOptions = {}): string {
  const size = opts.size ?? 232;
  const margin = opts.margin ?? 4;
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const dim = n + margin * 2;
  let path = '';
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      if (qr.isDark(row, col)) path += `M${col + margin} ${row + margin}h1v1h-1z`;
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${size}" height="${size}" ` +
    `shape-rendering="crispEdges" role="img" aria-label="QR code linking to this page">` +
    `<rect width="${dim}" height="${dim}" fill="#ffffff"/><path d="${path}" fill="#0b0b0b"/></svg>`
  );
}
