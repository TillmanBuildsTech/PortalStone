import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

describe('the one-time re-read after an upgrade', () => {
  it('happens once, even when a log has nothing to parse', async () => {
    const root = mkdtempSync(join(tmpdir(), 'portalstone-reread-'));
    const logs = join(root, 'wow', '_retail_', 'Logs');
    mkdirSync(logs, { recursive: true });
    writeFileSync(
      join(logs, 'WoWCombatLog-111226_210000.txt'),
      '11/12/2026 21:00:00.000-0  COMBAT_LOG_VERSION,22,ADVANCED_LOG_ENABLED,1,BUILD_VERSION,1.60.1,PROJECT_ID,18\n',
    );
    const start = async () => {
      const args = ['--import', tsx, main, '--once', '--install', join(root, 'wow'), '--db', join(root, 'ps.db')];
      return (await promisify(execFile)(process.execPath, args)).stdout;
    };

    const first = await start();
    expect(first).toContain('re-reading logs once');
    expect(first).toContain('no combat yet');
    expect(first).toContain('0 error(s)');
    expect(await start()).not.toContain('re-reading logs once');
  }, 60_000);
});
