import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { networkInterfaces } from 'node:os';
import { advertisedAddresses, roomAddress, secureAddresses, tailscaleIdentity } from './src/lan/address.ts';

function findCommand() {
  if (process.platform === 'win32' && process.env.ProgramFiles) {
    const program = join(process.env.ProgramFiles, 'Tailscale', 'tailscale.exe');
    if (existsSync(program)) return program;
  }
  return 'tailscale';
}

function tailscaleJSON(command, args) {
  return new Promise(resolve => execFile(command, args, { encoding: 'utf8', timeout: 1750, windowsHide: true, maxBuffer: 2_000_000 },
    (error, stdout) => {
      if (error) { resolve({}); return; }
      try { resolve(JSON.parse(stdout)); }
      catch { resolve({}); }
    }));
}

export async function roomNetwork(port) {
  const command = findCommand();
  const status = await tailscaleJSON(command, ['status', '--json']);
  const { ips, dns } = tailscaleIdentity(status);
  let interfaces = {};
  try { interfaces = networkInterfaces(); }
  catch { /* Android may restrict interface enumeration. */ }
  const addresses = advertisedAddresses(interfaces, port, ips);
  const manual = process.env.CARDRIVE_ROOM_IP;
  if (manual) {
    try {
      const address = roomAddress(manual + ':' + port);
      if (!addresses.some(item => item.address === address)) addresses.push({ address, kind: 'lan', adapter: 'Вручную' });
    } catch { /* Ignore malformed legacy address overrides. */ }
  }
  if (!dns) return { addresses };
  const serve = await tailscaleJSON(command, ['serve', 'status', '--json']);
  const secure = secureAddresses(serve, dns, port);
  return {
    addresses: [...addresses, ...secure],
    serveCommand: secure.length ? undefined : 'tailscale serve --bg --https=8443 http://127.0.0.1:' + port,
  };
}
