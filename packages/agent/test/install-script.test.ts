import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../../install.ps1', import.meta.url));
const API = 'https://api.github.com/repos/TillmanBuildsTech/PortalStone/releases';

let server: Server | undefined;
afterEach(() => {
  server?.close();
});

/** Run install.ps1 as `irm | iex` would, against a stand-in for the releases API. */
async function install(setup: Buffer, checksum: string): Promise<{ code: number | null; output: string }> {
  server = createServer((req, res) => {
    const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    const asset = (name: string) => ({ name, browser_download_url: `${base}/${name}` });
    if (req.url === '/releases') {
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify([
          { assets: [asset('portalstone-3.0.0.zip')] }, // newer, but with no setup file
          { assets: [asset('PortalStone-Setup-2.0.0.exe'), asset('PortalStone-Setup-2.0.0.exe.sha256')] },
        ]),
      );
    } else if (req.url?.endsWith('.sha256')) res.end(`${checksum}\n`);
    else res.end(setup);
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/releases`;
  const source = await readFile(script, 'utf8');
  expect(source).toContain(API);

  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$input | Out-String | iex']);
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  child.stdin.end(source.replace(API, url));
  const code = await new Promise<number | null>((done) => child.on('close', done));
  return { code, output };
}

describe.skipIf(process.platform !== 'win32')('install.ps1', () => {
  // A harmless program that exits 0 stands in for the setup wizard.
  const standIn = () => readFile(join(process.env.SystemRoot!, 'System32', 'hostname.exe'));

  it('downloads the newest setup file, checks it and runs it', async () => {
    const setup = await standIn();
    const { output } = await install(setup, createHash('sha256').update(setup).digest('hex'));
    expect(output).toContain('PortalStone-Setup-2.0.0.exe');
    expect(output).toContain('PortalStone is installed');
  }, 60_000);

  it('does not run a download that fails its checksum', async () => {
    const { output } = await install(await standIn(), '0'.repeat(64));
    expect(output).toContain('does not match its published checksum');
    expect(output).not.toContain('Starting setup');
  }, 60_000);
});
