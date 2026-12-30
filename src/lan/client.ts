import type { Layout } from '../track';
import { connectionEndpoint } from './address';
import { LAN_VERSION, type ClientPacket, type Command, type CreatedRoom, type LanEvent, type LauncherInfo,
  type RoomAddress, type ServerPacket, type Session } from './protocol';

const STORAGE = 'cardrive.websocket.session.v3';
const CANNOT_CONNECT = 'Сервер недоступен. Проверьте адрес, порт, подключение к Tailscale, Radmin VPN или Wi-Fi и доступ через брандмауэр хоста.';
type Saved = { endpoint: string; session: Session };
type Pending = { resolve: () => void; reject: (error: Error) => void; timer: number };
type Handshake = Extract<ClientPacket, { type: 'join' | 'resume' }>;

async function fetchWithin(url: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 6000);
  try { return await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' }); }
  finally { clearTimeout(timer); }
}

export class LanClient {
  session: Session | null = null;
  online = false;
  addresses: RoomAddress[] = [];
  serveCommand?: string;
  private endpoint = '';
  private socket?: WebSocket;
  private pending = new Map<number, Pending>();
  private request = 0;
  private retry = 0;
  private lastInput = 0;
  private sequence = 0;
  private controls = '';
  private layout?: { revision: number; data: Layout };

  constructor(private readonly onEvent: (event: LanEvent) => void, private readonly onLink: (online: boolean) => void) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE) ?? 'null') as Saved | null;
      if (typeof saved?.session.player === 'string' && typeof saved.session.token === 'string') {
        this.endpoint = connectionEndpoint(saved.endpoint, location.protocol === 'https:');
        this.session = saved.session;
      }
    } catch { /* No stored room. */ }
    window.addEventListener('offline', () => {
      this.socket?.close();
      this.setLink(false);
    });
    window.addEventListener('online', () => this.connect());
  }

  private setLink(online: boolean) {
    if (this.online === online) return;
    this.online = online;
    this.onLink(online);
  }

  async info(): Promise<LauncherInfo | null> {
    if (location.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) return null;
    try {
      const response = await fetchWithin('/launcher/info');
      if (!response.ok) return null;
      const info = await response.json() as LauncherInfo;
      if (info.version !== LAN_VERSION) return null;
      this.addresses = info.addresses;
      this.serveCommand = info.serveCommand;
      return info;
    } catch { return null; }
  }

  async create(name: string, port: number, title: string, capacity: number) {
    const response = await fetchWithin('/launcher/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, port, title, capacity }),
    }).catch(() => { throw new Error('Лаунчер недоступен. Запустите CarDrive-LAN и откройте его окно.'); });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.error ?? 'Лаунчер не смог открыть порт.');
    }
    const created = await response.json() as CreatedRoom;
    this.addresses = created.addresses;
    this.serveCommand = created.serveCommand;
    this.endpoint = connectionEndpoint(created.endpoint, false);
    this.session = created.session;
    this.remember();
    await this.open({ type: 'resume', version: LAN_VERSION, token: created.session.token });
  }

  async join(address: string, name: string) {
    if (!name.trim()) throw new Error('Введите имя игрока.');
    this.endpoint = connectionEndpoint(address, location.protocol === 'https:');
    this.addresses = [];
    await this.open({ type: 'join', version: LAN_VERSION, name });
  }

  connect() {
    if (!this.session || this.socket) return;
    void this.open({ type: 'resume', version: LAN_VERSION, token: this.session.token }).catch(() => this.reconnect());
  }

  private remember() {
    try { sessionStorage.setItem(STORAGE, JSON.stringify({ endpoint: this.endpoint, session: this.session })); } catch {}
  }

  private reconnect() {
    clearTimeout(this.retry);
    if (this.session && !this.socket) this.retry = window.setTimeout(() => this.connect(), 1000);
  }

  private open(handshake: Handshake) {
    clearTimeout(this.retry);
    if (this.socket) return Promise.reject(new Error('Подключение уже выполняется.'));
    return new Promise<void>((resolve, reject) => {
      let socket: WebSocket;
      try { socket = new WebSocket(this.endpoint + '/room'); }
      catch { reject(new Error(CANNOT_CONNECT)); return; }
      this.socket = socket;
      this.layout = undefined;
      this.controls = '';
      let welcomed = false;
      const deadline = window.setTimeout(() => {
        reject(new Error(CANNOT_CONNECT));
        socket.close();
      }, 7000);
      socket.onopen = () => socket.send(JSON.stringify(handshake));
      socket.onmessage = message => {
        if (this.socket !== socket) return;
        let packet: ServerPacket;
        try { packet = JSON.parse(message.data) as ServerPacket; }
        catch { socket.close(); return; }
        if (packet.type === 'welcome') {
          welcomed = true;
          clearTimeout(deadline);
          this.session = packet.session;
          this.remember();
          this.setLink(true);
          resolve();
        } else if (packet.type === 'error') {
          clearTimeout(deadline);
          reject(new Error(packet.message));
          if (handshake.type === 'resume') this.close(packet.message);
          else socket.close();
        } else if (packet.type === 'track') {
          this.layout = { data: packet.data, revision: packet.revision };
        } else if (packet.type === 'reply') {
          const request = this.pending.get(packet.request);
          if (!request) return;
          clearTimeout(request.timer);
          this.pending.delete(packet.request);
          if (packet.error) request.reject(new Error(packet.error));
          else request.resolve();
        } else if (packet.type === 'closed') this.close();
        else this.onEvent(packet);
      };
      socket.onclose = () => {
        clearTimeout(deadline);
        if (!welcomed) reject(new Error(CANNOT_CONNECT));
        if (this.socket === socket) {
          this.socket = undefined;
          this.setLink(false);
          this.rejectPending();
          this.reconnect();
        }
      };
    });
  }

  track(revision: number) {
    if (this.layout?.revision !== revision) throw new Error('Хост ещё передаёт трассу. Попробуйте открыть гонку снова.');
    return this.layout.data;
  }

  async command(command: Command) {
    const socket = this.socket;
    if (!this.online || socket?.readyState !== WebSocket.OPEN) throw new Error('Связь с комнатой потеряна.');
    const request = ++this.request;
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(request);
        reject(new Error('Хост не ответил на команду.'));
      }, 4500);
      this.pending.set(request, { resolve, reject, timer });
      socket.send(JSON.stringify({ type: 'command', request, command } satisfies ClientPacket));
    });
  }

  input(gas: boolean, brake: boolean, recover = false) {
    const socket = this.socket;
    if (!this.online || socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 16_000) return;
    const now = performance.now();
    const controls = String(gas) + String(brake);
    if (!recover && now - this.lastInput < 55 && controls === this.controls) return;
    this.lastInput = now;
    this.controls = controls;
    this.sequence = Math.max(this.sequence + 1, Date.now() * 100);
    socket.send(JSON.stringify({ type: 'command', request: 0,
      command: { type: 'input', seq: this.sequence, gas, brake, recover } } satisfies ClientPacket));
  }

  leave() {
    const socket = this.socket;
    if (this.online && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'command', request: 0, command: { type: 'leave' } } satisfies ClientPacket));
    }
    this.close();
  }

  private rejectPending() {
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error('Связь с комнатой потеряна.'));
    }
    this.pending.clear();
  }

  close(reason?: string) {
    clearTimeout(this.retry);
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
    this.rejectPending();
    this.session = null;
    this.layout = undefined;
    this.controls = '';
    this.setLink(false);
    try { sessionStorage.removeItem(STORAGE); } catch {}
    this.onEvent({ type: 'closed', reason });
  }
}
