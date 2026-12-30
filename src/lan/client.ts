import type { Layout } from '../track';
import { LAN_VERSION, type Command, type LanEvent, type ServerInfo, type Session } from './protocol';

const STORAGE = 'cardrive.lan.session';

async function fetchWithin(url: string, init: RequestInit, timeout: number) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeout);
  try { return await fetch(url, { ...init, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

export class LanClient {
  session: Session | null = null;
  online = false;
  private source?: EventSource;
  private lastInput = 0;
  private sequence = 0;
  private controls = '';
  private sending = 0;
  private retry = 0;

  constructor(private readonly onEvent: (event: LanEvent) => void, private readonly onLink: (online: boolean) => void) {
    try {
      const session = JSON.parse(sessionStorage.getItem(STORAGE) ?? 'null') as Session | null;
      if (typeof session?.player === 'string' && typeof session.token === 'string') this.session = session;
    } catch { /* No stored room. */ }
    window.addEventListener('offline', () => this.interrupt());
    window.addEventListener('online', () => this.connect());
  }

  async info(): Promise<ServerInfo | null> {
    if (location.protocol !== 'http:') return null;
    try {
      const response = await fetchWithin('/lan/info', {}, 2500);
      if (!response.ok) return null;
      const info = await response.json() as ServerInfo;
      return info.version === LAN_VERSION ? info : null;
    } catch { return null; }
  }

  private async request<T>(path: string, value: unknown): Promise<T> {
    const response = await fetchWithin(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
    }, 4000);
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 401 && this.session) this.close();
      throw new Error(data.error ?? 'Не удалось связаться с хостом.');
    }
    return data as T;
  }

  async join(name: string, create: boolean) {
    this.session = await this.request<Session>('/lan/join', { version: LAN_VERSION, name, create });
    try { sessionStorage.setItem(STORAGE, JSON.stringify(this.session)); } catch {}
    this.connect();
  }

  connect() {
    if (!this.session || this.source) return;
    clearTimeout(this.retry);
    const source = new EventSource('/lan/events?token=' + encodeURIComponent(this.session.token));
    this.source = source;
    source.onopen = () => {
      if (this.source !== source) return;
      this.online = true;
      this.onLink(true);
    };
    source.onmessage = event => {
      if (this.source !== source) return;
      const packet = JSON.parse(event.data) as LanEvent;
      if (packet.type === 'closed') this.close();
      else this.onEvent(packet);
    };
    source.onerror = () => {
      if (this.source !== source) return;
      if (source.readyState === EventSource.CLOSED) this.interrupt();
      else {
        this.online = false;
        this.onLink(false);
      }
    };
  }

  private interrupt() {
    this.source?.close();
    this.source = undefined;
    if (this.online) { this.online = false; this.onLink(false); }
    clearTimeout(this.retry);
    if (this.session) this.retry = window.setTimeout(() => void this.checkSession(), 1000);
  }

  private async checkSession() {
    const current = this.session;
    if (!current || this.source) return;
    try {
      const response = await fetchWithin('/lan/session?token=' + encodeURIComponent(current.token), {}, 2500);
      if (this.session !== current || this.source) return;
      if (response.status === 401) this.close();
      else if (response.ok) this.connect();
      else this.interrupt();
    } catch { if (this.session === current && !this.source) this.interrupt(); }
  }

  async track(): Promise<Layout> {
    if (!this.session) throw new Error('Войдите в комнату.');
    const response = await fetchWithin('/lan/track?token=' + encodeURIComponent(this.session.token), {}, 5000);
    if (!response.ok) throw new Error('Не удалось получить трассу с хоста.');
    return await response.json() as Layout;
  }

  async command(command: Command) {
    if (!this.session) throw new Error('Войдите в комнату.');
    await this.request('/lan/action', { token: this.session.token, command });
  }

  input(gas: boolean, brake: boolean, recover = false) {
    if (!this.online) return;
    const now = performance.now();
    const controls = String(gas) + String(brake);
    const changed = controls !== this.controls;
    if (!recover && (now - this.lastInput < 55 && !changed || this.sending >= 2 && !changed)) return;
    this.lastInput = now;
    this.controls = controls;
    this.sequence = Math.max(this.sequence + 1, Date.now() * 100);
    this.sending++;
    void this.command({ type: 'input', seq: this.sequence, gas, brake, recover })
      .catch(() => { if (this.session) this.interrupt(); })
      .finally(() => { this.sending--; });
  }

  async leave() {
    if (this.session) await this.command({ type: 'leave' });
    this.close();
  }

  close() {
    clearTimeout(this.retry);
    this.source?.close();
    this.source = undefined;
    this.session = null;
    this.online = false;
    this.controls = '';
    try { sessionStorage.removeItem(STORAGE); } catch {}
    this.onLink(false);
    this.onEvent({ type: 'closed' });
  }
}
