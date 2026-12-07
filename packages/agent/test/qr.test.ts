import { describe, expect, it } from 'vitest';
import { qrSvg } from '../src/ui/qr';

/**
 * The QR is drawn, not fetched — so what matters is that it produces a self-contained SVG with a
 * real module grid, scaled to the requested size, and that different URLs make different codes.
 */
describe('qrSvg', () => {
  it('renders an inline SVG with a dark module path and no external reference', () => {
    const svg = qrSvg('http://192.168.1.23:48120/');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('viewBox="0 0 ');
    expect(svg).toContain('<path d="M'); // at least one dark module
    expect(svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/); // no network URL baked in besides the SVG ns
  });

  it('honours the requested pixel size', () => {
    expect(qrSvg('x', { size: 300 })).toContain('width="300" height="300"');
  });

  it('encodes different text into different codes', () => {
    expect(qrSvg('http://10.0.0.5:48120/')).not.toBe(qrSvg('http://10.0.0.6:48120/'));
  });
});
