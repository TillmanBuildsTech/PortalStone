/**
 * The machine's own network addresses, used only when LAN serving is turned on (`--lan`): the UI is
 * bound to 127.0.0.1 otherwise and none of this is consulted.
 */
import { networkInterfaces } from 'node:os';

/** True for the RFC 1918 private ranges — the addresses a phone on the same home/office net uses. */
function isPrivateV4(addr: string): boolean {
  if (addr.startsWith('10.') || addr.startsWith('192.168.')) return true;
  if (addr.startsWith('172.')) {
    const second = Number(addr.split('.')[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

/**
 * This machine's non-internal IPv4 addresses, private ones first. These are the hosts a device on
 * the same network can reach, so they are both what the QR points at and what the server accepts as
 * a Host header once LAN serving is on. Empty when the machine is on no network.
 */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const iface of Object.values(networkInterfaces())) {
    for (const addr of iface ?? []) {
      if (addr.family === 'IPv4' && !addr.internal) out.push(addr.address);
    }
  }
  return out.sort((a, b) => Number(isPrivateV4(b)) - Number(isPrivateV4(a)));
}

/** The address to show on the QR / connect page: the first private one, else any, else null. */
export function primaryLanAddress(addresses: string[] = lanAddresses()): string | null {
  return addresses[0] ?? null;
}
