/**
 * The connect page: a QR code a phone can scan to open this same UI from the couch.
 *
 * A checkbox turns LAN serving on and off. Off (the default), the server is bound to 127.0.0.1 and
 * a phone has nothing to reach; on, the listener is re-bound to the LAN, the QR points at this
 * machine's address, and any alternates are listed, because a machine can sit on more than one
 * network and only the phone knows which one it shares.
 */
import { esc } from '../format';
import { emptyState, metas, page, section } from '../shell';
import type { Ctx } from '../context';
import { qrSvg } from '../qr';
import { primaryLanAddress } from '../../net';

export interface ConnectInfo {
  /** whether the server was started with LAN serving on */
  lan: boolean;
  /** this machine's LAN IPv4 addresses (private first), empty when on no network */
  addresses: string[];
  port: number;
}

/** The white tile the QR sits on, centred, so a camera has the contrast and quiet zone it needs. */
function qrCard(url: string): string {
  return `<div style="display:inline-block;background:#fff;padding:14px;border-radius:12px;
    box-shadow:0 10px 30px -12px rgba(0,0,0,.7),inset 0 0 0 1px rgba(0,0,0,.08)">${qrSvg(url)}</div>`;
}

/**
 * The on/off switch. A checkbox that submits on change (no page-wide script needed), with a plain
 * submit button for the scriptless case, posting to /api/lan.
 */
function toggle(enabled: boolean): string {
  return `<form method="post" action="/api/lan" style="margin:14px 0 2px">
    <label style="display:inline-flex;align-items:center;gap:10px;cursor:pointer;font-size:14px;color:var(--ink-strong)">
      <input type="checkbox" name="lan" value="on"${enabled ? ' checked' : ''}
        onchange="this.form.submit()" style="width:17px;height:17px;accent-color:var(--accent);cursor:pointer">
      Serve to my local network${enabled ? '' : ' <span class="pill">off</span>'}</label>
    <noscript> <button type="submit" class="linkbtn" style="margin-left:10px">Apply</button></noscript>
  </form>`;
}

export function renderConnect(ctx: Ctx, info: ConnectInfo): string {
  const head = `<h1>Connect a phone</h1>
    ${metas(['scan to open this dashboard on another device on your network'])}
    ${toggle(info.lan)}`;

  if (!info.lan) {
    return page(
      'Connect',
      `${head}
      ${emptyState(
        `LAN access is off, so this stays private to this computer — nothing is reachable from your
         phone yet. Tick the box above and a QR code appears here.`,
      )}
      <div class="notice warn" style="margin-top:18px">With LAN access on, anyone on the same network
        can open this dashboard. It is still never reachable from the internet, and nothing is sent
        anywhere — the page is only served to devices that can already reach this machine.</div>`,
      { active: 'connect', ctx },
    );
  }

  const primary = primaryLanAddress(info.addresses);
  if (!primary) {
    return page(
      'Connect',
      `${head}
      ${emptyState(
        `LAN access is on, but this machine has no network address right now — it looks offline or
         connected to nothing. Join a Wi-Fi or wired network and reload this page.`,
      )}`,
      { active: 'connect', ctx },
    );
  }

  const url = `http://${primary}:${info.port}/`;
  const others = info.addresses.filter((a) => a !== primary);
  const alternates =
    others.length === 0
      ? ''
      : `<div class="sub" style="margin-top:14px">On a different network? This machine is also at
          ${others.map((a) => `<span class="mono">http://${esc(a)}:${info.port}/</span>`).join(', ')}.</div>`;

  return page(
    'Connect',
    `${head}
    ${section(
      'Scan this',
      `<div style="text-align:center;margin:18px 0 6px">
        ${qrCard(url)}
        <div style="margin-top:14px;font-size:15px;color:var(--ink-strong)">
          <a href="${esc(url)}">${esc(url)}</a></div>
        <div class="sub" style="margin-top:4px">Point your phone's camera at the code, or type the
          address into its browser. Keep the phone on the same Wi-Fi as this computer.</div>
        ${alternates}
      </div>`,
    )}
    <div class="notice" style="margin-top:8px">Anyone on this network can open the dashboard while
      LAN access is on. It is never reachable from the internet, and nothing leaves this machine —
      the pages are served straight to devices on your network.</div>`,
    { active: 'connect', ctx },
  );
}
