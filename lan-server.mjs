import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildTrack } from './src/generator.ts';
import { LanRoom } from './src/lan/room.ts';
import { LAN_VERSION, MAX_LAN_PAYLOAD } from './src/lan/protocol.ts';

const args = process.argv.slice(2);
const portArg = args.indexOf('--port');
const port = portArg === -1 ? 5179 : Number(args[portArg + 1]);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Порт должен быть числом от 0 до 65535.');
const bind = args.includes('--loopback') ? '127.0.0.1' : '0.0.0.0';
const html = await readFile(new URL('./CarDrive.html', import.meta.url)).catch(() => {
  throw new Error('Поместите CarDrive.html рядом с ' + fileURLToPath(import.meta.url));
});
const starter = buildTrack(28, 2, 4, 50, 8731).layout;
starter.name = 'Клубная трасса';
let room;
let listeningPort = port;
let addresses = [];
const identity = () => ({ player: randomUUID(), token: randomUUID() });
const local = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

function json(res, code, payload) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

async function body(req) {
  if (!String(req.headers['content-type']).startsWith('application/json')) throw new Error('Ожидался JSON.');
  if (Number(req.headers['content-length']) > MAX_LAN_PAYLOAD) throw new Error('Слишком большой запрос.');
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > MAX_LAN_PAYLOAD) throw new Error('Слишком большой запрос.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function stream(req, res, token) {
  if (!room?.has(token)) return json(res, 401, { error: 'Сеанс больше не действует.' });
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    'Referrer-Policy': 'no-referrer',
  });
  res.flushHeaders();
  res.write('retry: 1000\n\n');
  const stop = room.attach(token, event => {
    if (res.destroyed || res.writableEnded) return;
    if (event.type === 'race' && res.writableNeedDrain) return;
    res.write('data: ' + JSON.stringify(event) + '\n\n');
    if (event.type === 'closed') res.end();
  }, performance.now());
  const keepAlive = setInterval(() => {
    if (!res.writableNeedDrain) res.write(': heartbeat\n\n');
  }, 5000);
  res.on('close', () => { clearInterval(keepAlive); stop(); });
}

const server = createServer({ requestTimeout: 15_000 }, async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET') {
      if (url.pathname === '/' || url.pathname === '/CarDrive.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        return res.end(html);
      }
      if (url.pathname === '/lan/info') {
        return json(res, 200, { version: LAN_VERSION, canCreate: local(req), room: !!room && !room.closed, addresses });
      }
      if (url.pathname === '/lan/events') return stream(req, res, url.searchParams.get('token'));
      if (url.pathname === '/lan/session') {
        return room?.has(url.searchParams.get('token')) ? json(res, 200, { ok: true }) : json(res, 401, { error: 'Сеанс больше не действует.' });
      }
      if (url.pathname === '/lan/track') {
        const token = url.searchParams.get('token');
        if (!room?.has(token)) return json(res, 401, { error: 'Сеанс больше не действует.' });
        return json(res, 200, room.track(token));
      }
    }
    if (req.method === 'POST' && ['/lan/join', '/lan/action'].includes(url.pathname)) {
      if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) {
        return json(res, 403, { error: 'Откройте игру по адресу сервера CarDrive.' });
      }
      const payload = await body(req);
      const now = performance.now();
      if (url.pathname === '/lan/join') {
        if (payload?.version !== LAN_VERSION || typeof payload.name !== 'string') throw new Error('Обновите страницу игры.');
        const session = identity();
        if (payload.create === true) {
          if (!local(req)) return json(res, 403, { error: 'Создать комнату можно в браузере компьютера хоста.' });
          if (room && !room.closed) return json(res, 409, { error: 'На этом сервере уже открыта комната.' });
          room = new LanRoom(session, payload.name, starter, now);
        } else {
          if (!room || room.closed) return json(res, 404, { error: 'Хост ещё не создал комнату.' });
          room.join(session, payload.name, now);
        }
        return json(res, 201, session);
      }
      if (!room?.has(payload?.token)) return json(res, 401, { error: 'Сеанс больше не действует.' });
      room.command(payload.token, payload.command, now);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'Адрес не найден.' });
  } catch (error) {
    if (!res.headersSent && !res.destroyed) json(res, 400, { error: error.message || 'Ошибка запроса.' });
    else if (!res.writableEnded) res.end();
  }
});
server.maxConnections = 80;
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? 'Порт уже занят. Укажите другой через --port.' : error.message);
  process.exitCode = 1;
});
server.listen(port, bind, () => {
  listeningPort = server.address().port;
  const interfaces = Object.values(networkInterfaces()).flat().filter(address => address && address.family === 'IPv4' && !address.internal);
  const localAddress = 'http://127.0.0.1:' + listeningPort + '/?lan';
  addresses = bind === '0.0.0.0'
    ? [...new Set(interfaces.map(address => 'http://' + address.address + ':' + listeningPort + '/?lan'))]
    : [];
  console.log('CARDRIVE_URL=' + localAddress);
  console.log('Хост открывает: ' + localAddress);
  for (const address of addresses) console.log('Игроки подключаются: ' + address);
});
setInterval(() => room?.advance(performance.now()), 8).unref();
