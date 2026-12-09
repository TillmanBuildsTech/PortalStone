import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROVIDERS } from '../src/providers';
import { evaluateQuery } from '../src/query/engine';

/**
 * Every ready-made query runs against the shape its addon really writes. The shapes below mirror the
 * files the app already reads in production (BagBrother's realm → character table, and the
 * PortalStone sensor's schema 2).
 */
const DIR = mkdtempSync(join(tmpdir(), 'portalstone-recipes-'));
const SHAPES: Record<string, string> = {
  'BagBrother.lua': `BrotherBags = {
["forever"] = { ["Aldric"] = { ["money"] = 15207900, ["equip"] = { "6713" } }, ["Tsk"] = { ["money"] = 98000 } },
}`,
  'PortalStone.lua': `PortalStoneDB = { ["schema"] = 2, ["chars"] = {
["Slouch Mage-Forever"] = { ["meta"] = { ["name"] = "Slouch Mage", ["level"] = 15 }, ["played"] = { ["total"] = 360000 } },
["Dead-Forever"] = { ["meta"] = { ["name"] = "Dead", ["level"] = 32 }, ["played"] = { ["total"] = 7200 } },
} }`,
};

describe('ready-made queries', () => {
  for (const [file, note] of Object.entries(PROVIDERS)) {
    for (const r of note.recipes ?? []) {
      it(`${file}: ${r.name}`, async () => {
        const body = SHAPES[file];
        expect(body, `add a real shape for ${file}`).toBeDefined();
        const path = join(DIR, file);
        writeFileSync(path, body!);
        const res = await evaluateQuery({ expression: r.expression, files: [{ path, account: 'A', mtimeMs: 1, bytes: body!.length }], accounts: 'combine', hidden: [] });
        expect(res.ok, JSON.stringify(res)).toBe(true);
        if (res.ok) expect(['number', 'breakdown']).toContain(res.kind);
      });
    }
  }
});
