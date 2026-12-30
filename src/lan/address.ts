import type { RoomAddress } from './protocol';

const ipv4 = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/;

export function roomAddress(value: string) {
  const match = ipv4.exec(value.trim());
  if (!match) throw new Error('Введите IP:PORT, например 100.85.12.34:7777.');
  const ip = match[1].split('.').map(Number);
  const port = Number(match[2]);
  if (ip.some(n => n > 255) || port < 1 || port > 65535) throw new Error('Проверьте IP и порт комнаты.');
  return ip.join('.') + ':' + port;
}

export function connectionEndpoint(value: string, securePage: boolean) {
  const raw = value.trim();
  if (/^(?:https:\/\/|wss:\/\/|[a-z0-9-]+\.[a-z0-9-]+\.)/i.test(raw) && /\.ts\.net(?::\d+)?\/?$/i.test(raw)) {
    let url: URL;
    try { url = new URL(/^\w+:\/\//i.test(raw) ? raw : 'https://' + raw); }
    catch { throw new Error('Проверьте DNS-адрес Tailscale Serve и порт комнаты.'); }
    if (!/^([a-z0-9-]+\.){2,}ts\.net$/i.test(url.hostname) || url.pathname !== '/'
      || url.username || url.password || url.search || url.hash || url.port === '0') {
      throw new Error('Укажите DNS-адрес Tailscale Serve, например pc.example.ts.net:8443.');
    }
    return 'wss://' + url.host;
  }
  const numeric = raw.replace(/^ws:\/\//i, '');
  if (securePage) {
    if (!ipv4.test(numeric)) throw new Error('Введите адрес комнаты в формате IP:PORT или DNS-адрес Tailscale Serve.');
    roomAddress(numeric);
    throw new Error('HTTPS блокирует подключение по IP:PORT. Введите DNS-адрес Tailscale Serve или откройте локальный CarDrive.html.');
  }
  return 'ws://' + roomAddress(numeric);
}

export function isTailscaleIP(address: string) {
  const match = /^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  return !!match && Number(match[1]) >= 64 && Number(match[1]) <= 127 && Number(match[2]) <= 255 && Number(match[3]) <= 255;
}

type InterfaceAddress = { family: string | number; address: string; internal: boolean };
interface TailscaleStatus { BackendState?: string; TailscaleIPs?: unknown; Self?: { DNSName?: string } }
export function tailscaleIdentity(status: TailscaleStatus) {
  if (status.BackendState !== 'Running') return { ips: [] as string[], dns: '' };
  const ips = Array.isArray(status.TailscaleIPs)
    ? status.TailscaleIPs.filter((ip): ip is string => typeof ip === 'string' && isTailscaleIP(ip)) : [];
  const candidate = status.Self?.DNSName?.replace(/\.$/, '').toLowerCase() ?? '';
  const dns = /^([a-z0-9-]+\.){2,}ts\.net$/.test(candidate) ? candidate : '';
  return { ips, dns };
}

export function advertisedAddresses(interfaces: Record<string, InterfaceAddress[] | undefined>, port: number,
  tailscaleIPs: readonly string[] = []) {
  const found = new Map<string, RoomAddress>();
  for (const ip of tailscaleIPs) if (isTailscaleIP(ip)) {
    const address = ip + ':' + port;
    found.set(address, { address, kind: 'tailscale', adapter: 'Tailscale' });
  }
  for (const [adapter, entries] of Object.entries(interfaces)) {
    for (const item of entries ?? []) {
      if ((item.family !== 'IPv4' && item.family !== 4) || item.internal) continue;
      const address = item.address + ':' + port;
      if (found.get(address)?.kind === 'tailscale') continue;
      const kind = /tailscale/i.test(adapter) && isTailscaleIP(item.address) ? 'tailscale'
        : /radmin/i.test(adapter) || item.address.startsWith('26.') ? 'radmin' : 'lan';
      if (!found.has(address) || kind !== 'lan') found.set(address, { address, kind, adapter });
    }
  }
  const order = { tailscale: 0, radmin: 1, lan: 2, wss: 3 };
  return [...found.values()].sort((a, b) => order[a.kind] - order[b.kind]);
}

type ServeStatus = {
  TCP?: Record<string, { HTTPS?: boolean; TerminateTLS?: string }>;
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>;
  AllowFunnel?: Record<string, boolean>;
};

export function secureAddresses(status: ServeStatus, dns: string, roomPort: number): RoomAddress[] {
  if (!dns) return [];
  const found: RoomAddress[] = [];
  for (const [authority, site] of Object.entries(status.Web ?? {})) {
    const [host, port] = authority.toLowerCase().split(':');
    if (dns !== host || !port || !status.TCP?.[port]?.HTTPS || status.AllowFunnel?.[authority]) continue;
    const proxy = site.Handlers?.['/']?.Proxy;
    if (proxy !== 'http://127.0.0.1:' + roomPort && proxy !== 'http://127.0.0.1:' + roomPort + '/') continue;
    found.push({ address: authority.toLowerCase(), kind: 'wss', adapter: 'Tailscale Serve' });
  }
  return found;
}

type UpgradeHeaders = Record<string, string | string[] | undefined>;
const localPages = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function allowsRoomOrigin(headers: UpgradeHeaders, remote: string | undefined, addresses: readonly RoomAddress[]) {
  if (headers['tailscale-funnel-request']) return false;
  const origin = headers.origin;
  if (!origin || origin === 'null') return true;
  if (typeof origin !== 'string') return false;
  try {
    const page = new URL(origin);
    if (page.protocol === 'http:') return localPages.has(page.hostname) || page.host === headers.host;
    if (page.protocol !== 'https:' || remote !== '127.0.0.1' || headers['x-forwarded-proto'] !== 'https') return false;
    const secureHosts = addresses.filter(item => item.kind === 'wss').map(item => new URL('https://' + item.address));
    const forwarded = headers['x-forwarded-host'] ?? headers.host;
    if (typeof forwarded !== 'string') return false;
    const target = new URL('https://' + forwarded);
    if (!secureHosts.some(url => url.host === target.host)) return false;
    return page.origin === 'https://vorotninegor-png.github.io' || secureHosts.some(url => url.origin === page.origin);
  } catch { return false; }
}
