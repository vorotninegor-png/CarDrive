import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { buildTrack } from './src/generator.ts';
import { allowsRoomOrigin } from './src/lan/address.ts';
import { roomNetwork } from './tailscale-node.mjs';
import { LanRoom } from './src/lan/room.ts';
import { LAN_VERSION, MAX_LAN_PAYLOAD } from './src/lan/protocol.ts';

const args = process.argv.slice(2);
const portArg = args.indexOf('--port');
const launcherPort = portArg === -1 ? 5179 : Number(args[portArg + 1]);
if (!Number.isInteger(launcherPort) || launcherPort < 0 || launcherPort > 65535) throw new Error('Порт лаунчера должен быть числом от 0 до 65535.');
const html = await readFile(new URL('./CarDrive.html', import.meta.url)).catch(() => {
  throw new Error('Поместите CarDrive.html рядом с ' + fileURLToPath(import.meta.url));
});
const starter = buildTrack(28, 2, 4, 50, 8731, [], true).layout;
starter.name = 'Клубная трасса';
let active;
let starting = false;
const identity = () => ({ player: randomUUID(), token: randomUUID() });
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);

function json(res, code, payload) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

async function body(req) {
  if (!String(req.headers['content-type']).startsWith('application/json')) throw new Error('Ожидался JSON.');
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 4096) throw new Error('Слишком большой запрос.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function serveGame(req, res) {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (req.method === 'GET' && (path === '/' || path === '/CarDrive.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(html);
    return true;
  }
  return false;
}

function makeGame(room, routing) {
  const game = createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!serveGame(req, res)) json(res, 404, { error: 'Адрес не найден.' });
  });
  const webSockets = new WebSocketServer({ noServer: true, maxPayload: MAX_LAN_PAYLOAD, perMessageDeflate: false });
  game.on('upgrade', (req, socket, head) => {
    if (req.url !== '/room' || webSockets.clients.size >= 16) return socket.destroy();
    if (!allowsRoomOrigin(req.headers, req.socket.remoteAddress, routing.addresses)) return socket.destroy();
    webSockets.handleUpgrade(req, socket, head, client => webSockets.emit('connection', client));
  });

  webSockets.on('connection', socket => {
    let session;
    let detach;
    let revision = 0;
    let alive = true;
    const send = packet => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (packet.type === 'race' && socket.bufferedAmount > 64_000) return;
      socket.send(JSON.stringify(packet));
    };
    const welcome = setTimeout(() => socket.close(1008, 'Требуется подключение'), 8000);
    const heartbeat = setInterval(() => {
      if (!alive) { socket.terminate(); return; }
      alive = false;
      socket.ping();
    }, 3500);
    socket.on('pong', () => { alive = true; });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      detach?.();
      clearInterval(heartbeat);
      clearTimeout(welcome);
    });
    socket.on('message', data => {
      let packet;
      try {
        packet = JSON.parse(String(data));
        if (!session) {
          if (packet?.version !== LAN_VERSION) throw new Error('Версии игры различаются. Скачайте одинаковую сборку.');
          if (packet.type === 'join' && typeof packet.name === 'string') {
            session = identity();
            room.join(session, packet.name, performance.now());
          } else if (packet.type === 'resume' && typeof packet.token === 'string') {
            session = room.session(packet.token);
          } else throw new Error('Неверный запрос на вход.');
          clearTimeout(welcome);
          send({ type: 'welcome', session });
          detach = room.attach(session.token, event => {
            if (event.type === 'lobby' && event.data.track.revision !== revision) {
              revision = event.data.track.revision;
              send({ type: 'track', revision, data: room.track(session.token) });
            }
            send(event);
            if (event.type === 'closed') socket.close(1000);
          }, performance.now());
          return;
        }
        if (packet?.type !== 'command' || !Number.isSafeInteger(packet.request)) throw new Error('Неверная команда.');
        room.command(session.token, packet.command, performance.now());
        if (packet.request) send({ type: 'reply', request: packet.request });
      } catch (error) {
        if (packet?.type === 'command' && packet.request && detach) send({ type: 'reply', request: packet.request, error: error.message });
        else if (!detach) { send({ type: 'error', message: error.message }); socket.close(1008); }
      }
    });
  });
  return { game, webSockets };
}

async function createRoom(port, name, title, capacity) {
  if (active || starting) throw new Error('На этом лаунчере уже открыта комната.');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Укажите порт от 1024 до 65535.');
  if (port === launcher.address().port) throw new Error('Этот порт уже занят лаунчером. Выберите другой порт.');
  if (typeof name !== 'string' || !name.trim()) throw new Error('Введите имя игрока.');
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 48) throw new Error('Введите название комнаты до 48 символов.');
  if (![2, 3, 4].includes(capacity)) throw new Error('Выберите от 2 до 4 игроков.');
  starting = true;
  try {
    const session = identity();
    const room = new LanRoom(session, name, starter, performance.now(), title.trim(), capacity);
    const routing = await roomNetwork(port);
    const { game, webSockets } = makeGame(room, routing);
    await new Promise((resolve, reject) => {
      game.once('error', reject);
      game.listen(port, '0.0.0.0', resolve);
    }).catch(error => {
      webSockets.close();
      if (error.code === 'EADDRINUSE') throw new Error('Этот порт уже занят. Выберите другой порт.');
      if (error.code === 'EACCES') throw new Error('Нет доступа к этому порту.');
      throw error;
    });
    active = { room, game, webSockets, port, routing, endpoint: '127.0.0.1:' + port };
    return { session, endpoint: active.endpoint, ...routing };
  } finally { starting = false; }
}

const launcher = createServer({ requestTimeout: 15000 }, async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const requestHost = new URL('http://' + req.headers.host);
    if (!loopback.has(requestHost.hostname) || (requestHost.port || '80') !== String(launcher.address().port)) {
      return json(res, 403, { error: 'Откройте CarDrive через локальный лаунчер.' });
    }
    const path = new URL(req.url, 'http://localhost').pathname;
    if (serveGame(req, res)) return;
    if (req.method === 'GET' && path === '/launcher/info') {
      const current = active;
      if (current && !current.room.closed) {
        Object.assign(current.routing, await roomNetwork(current.port));
        if (current === active && !current.room.closed) {
          return json(res, 200, { version: LAN_VERSION, room: true, ...current.routing });
        }
      }
      return json(res, 200, { version: LAN_VERSION, room: false, addresses: [] });
    }
    if (req.method === 'POST' && path === '/launcher/start') {
      if (req.headers.origin !== requestHost.origin) return json(res, 403, { error: 'Откройте CarDrive через лаунчер.' });
      const input = await body(req);
      return json(res, 201, await createRoom(input?.port, input?.name, input?.title, input?.capacity));
    }
    return json(res, 404, { error: 'Адрес не найден.' });
  } catch (error) {
    if (!res.headersSent && !res.destroyed) json(res, 400, { error: error.message || 'Ошибка запуска сервера.' });
  }
});
launcher.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? 'Порт лаунчера уже занят. Укажите другой через --port.' : error.message);
  process.exitCode = 1;
});
launcher.listen(launcherPort, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + launcher.address().port + '/';
  console.log('CARDRIVE_URL=' + url);
  console.log('CarDrive: ' + url);
  if (args.includes('--open')) {
    const windows = process.platform === 'win32';
    const command = windows ? 'rundll32.exe' : process.env.TERMUX_VERSION ? 'termux-open-url' : 'xdg-open';
    const child = spawn(command, windows ? ['url.dll,FileProtocolHandler', url] : [url], { stdio: 'ignore', windowsHide: true });
    child.on('error', () => console.log('Откройте адрес CarDrive в браузере.'));
    child.unref();
  }
});
setInterval(() => {
  if (!active) return;
  active.room.advance(performance.now());
  if (!active.room.closed) return;
  const { game, webSockets } = active;
  active = undefined;
  webSockets.close();
  game.close();
}, 8).unref();
