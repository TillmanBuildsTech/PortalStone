import { lanSwitchPage } from '../src/server';
import { describe, expect, it } from 'vitest';
import { renderConnect } from '../src/ui/pages/connect';
import type { Ctx } from '../src/ui/context';

/**
 * The /connect page is a pure function of the LAN state the server hands it, so the checkbox and
 * the QR can be asserted directly: off shows an unchecked box and no code, on shows a checked box
 * and a code pointing at the LAN address.
 */
const ctx = { lastScan: { at: 0, entries: 0, errors: 0 } } as unknown as Ctx;

describe('renderConnect', () => {
  it('off: unchecked toggle, the warning, and no QR', () => {
    const html = renderConnect(ctx, { lan: false, addresses: [], port: 48120 });
    expect(html).toContain('name="lan"');
    expect(html).not.toContain('value="on" checked');
    expect(html).toContain('LAN access is off');
    expect(html).not.toContain('aria-label="QR code');
    // Always posts to the toggle endpoint, so the checkbox can flip it live.
    expect(html).toContain('action="/api/lan"');
  });

  it('on: checked toggle and a QR pointing at the LAN address', () => {
    const html = renderConnect(ctx, { lan: true, addresses: ['192.168.1.42'], port: 48120 });
    expect(html).toContain('value="on" checked');
    expect(html).toContain('aria-label="QR code');
    expect(html).toContain('http://192.168.1.42:48120/');
  });

  it('on but no network: says so instead of rendering a dead QR', () => {
    const html = renderConnect(ctx, { lan: true, addresses: [], port: 48120 });
    expect(html).toContain('value="on" checked');
    expect(html).toContain('no network address');
    expect(html).not.toContain('aria-label="QR code');
  });

  it('on with several addresses lists the alternates', () => {
    const html = renderConnect(ctx, { lan: true, addresses: ['192.168.1.42', '10.0.0.5'], port: 48120 });
    expect(html).toContain('http://192.168.1.42:48120/'); // primary (private, first)
    expect(html).toContain('http://10.0.0.5:48120/'); // alternate
  });
});

describe('lanSwitchPage', () => {
  it('waits for the re-bound listener instead of redirecting into the gap', () => {
    const html = lanSwitchPage(true);
    expect(html).toContain('Turning LAN access on');
    expect(html).toContain("fetch('/api/lan'");
    expect(html).toContain("location.replace('/connect')");
    // without script, a refresh late enough that the re-bind has finished
    expect(html).toContain('<meta http-equiv="refresh" content="4;url=/connect">');
  });
});
