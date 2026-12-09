import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Store } from '../src/store';
import type { Ctx } from '../src/ui/context';
import { logAnchor, page, scanStatus, table } from '../src/ui/shell';
import { renderDiagnostics } from '../src/ui/pages/diagnostics';

const DIR = mkdtempSync(join(tmpdir(), 'portalstone-shell-'));
const open: Store[] = [];
afterEach(() => {
  while (open.length) open.pop()!.close();
});

function ctxWith(errors: { path: string; error: string | null }[]): Ctx {
  const store = new Store(join(DIR, `db-${Math.random().toString(36).slice(2)}.sqlite`));
  open.push(store);
  for (const e of errors) {
    store.saveLogProgress({
      path: e.path, flavor: '_forever_', bytes: 10, mtimeMs: 1, offset: 0, layout: null, lines: 0,
      unparsed: 0, unknownLines: 0, build: null, advanced: null, characterGuid: null, characterName: null,
      lastError: e.error, scannedMs: Date.now(),
    });
  }
  return {
    store, installs: [], dbPath: ':memory:', character: null, characterName: null, characterGuid: null,
    charQuery: '', lastScan: { at: Date.now(), entries: errors.length, errors: errors.filter((e) => e.error).length },
  };
}

describe('header scan chip', () => {
  it('is a quiet status when every log reads', () => {
    const html = scanStatus(ctxWith([{ path: 'C:/WoW/Logs/WoWCombatLog-a.txt', error: null }]));
    expect(html).toContain('Scanned');
    expect(html).not.toContain('href');
  });

  it('links straight to the one failing log on the diagnostics page', () => {
    const bad = 'C:\\WoW\\_classic_\\Logs\\WoWCombatLog-b.txt';
    const ctx = ctxWith([
      { path: 'C:/WoW/Logs/WoWCombatLog-a.txt', error: null },
      { path: bad, error: 'layout_unknown: nothing fitted' },
    ]);
    const html = scanStatus(ctx);
    expect(html).toContain(`href="/diagnostics#${logAnchor(bad)}"`);
    expect(html).toContain('WoWCombatLog-b.txt: layout_unknown');
    expect(html).toMatch(/1 <span class="long">log <\/span>error</);
    // ...and that anchor exists there, beside the full error
    const diag = renderDiagnostics(ctx);
    expect(diag).toContain(`id="${logAnchor(bad)}"`);
    expect(diag).toContain('id="log-errors"');
    expect(diag).toContain('nothing fitted');
  });

  it('stays red after a rescan that skipped the unchanged failing log', () => {
    const bad = '/a/WoWCombatLog-1.txt';
    const ctx = ctxWith([{ path: bad, error: 'layout_unknown: x' }]);
    // The 60s rescan does not re-read an unchanged file, so it reports no errors of its own.
    ctx.lastScan = { at: Date.now(), entries: 1, errors: 0 };
    expect(scanStatus(ctx)).toContain(`href="/diagnostics#${logAnchor(bad)}"`);
    expect(renderDiagnostics(ctx)).toContain('1 error(s)');
    expect(renderDiagnostics(ctx)).not.toContain('no errors');
  });

  it('links to the list of failures when more than one log fails', () => {
    const ctx = ctxWith([
      { path: '/a/WoWCombatLog-1.txt', error: 'layout_unknown: x' },
      { path: '/a/WoWCombatLog-2.txt', error: 'layout_unknown: y' },
    ]);
    expect(scanStatus(ctx)).toContain('href="/diagnostics#log-errors"');
    expect(scanStatus(ctx)).toContain('2 <span class="long">log </span>errors');
  });
});

describe('shell layout', () => {
  it('groups the nav, capitalises it, and marks the active tab', () => {
    const html = page('Runs', '<p>x</p>', { active: 'runs' });
    for (const g of ['Play', 'Insights', 'Setup']) expect(html).toContain(`<div class="nav-group-title">${g}</div>`);
    expect(html).toContain('<span>Sessions</span>');
    expect(html).toMatch(/<div class="tabbar"[^>]*><a href="\/">.*?<a href="\/runs" class="on"/s);
  });

  it('labels each cell for the stacked phone layout and aligns headers with their cells', () => {
    const html = table(['when', 'zone', 'kills'], ['<tr><td class="l">a</td><td class="l">b</td><td>3</td></tr>'], {
      dense: true,
    });
    expect(html).toContain('class="dense stack"');
    expect(html).toContain('<td class="l" data-label="zone">b</td>');
    expect(html).toContain('<th class="l">zone</th>');
    expect(html).toContain('<th>kills</th>');
  });
});
