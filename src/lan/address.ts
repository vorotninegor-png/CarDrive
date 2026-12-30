import type { RoomAddress } from './protocol';

export function roomAddress(value: string) {
  const match = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(value.trim());
  if (!match) throw new Error('Введите адрес в формате IP:PORT, например 26.45.67.89:7777.');
  const ip = match[1].split('.').map(Number);
  const port = Number(match[2]);
  if (ip.some(n => n > 255) || port < 1 || port > 65535) throw new Error('Проверьте IP и порт комнаты.');
  return ip.join('.') + ':' + port;
}

type InterfaceAddress = { family: string | number; address: string; internal: boolean };

export function advertisedAddresses(interfaces: Record<string, InterfaceAddress[] | undefined>, port: number) {
  const found = new Map<string, RoomAddress>();
  for (const [adapter, entries] of Object.entries(interfaces)) {
    for (const item of entries ?? []) {
      if ((item.family !== 'IPv4' && item.family !== 4) || item.internal) continue;
      const address = item.address + ':' + port;
      const vpn = /radmin/i.test(adapter) || item.address.startsWith('26.');
      if (!found.has(address) || vpn) found.set(address, { address, vpn, adapter });
    }
  }
  return [...found.values()].sort((a, b) => Number(b.vpn) - Number(a.vpn));
}
