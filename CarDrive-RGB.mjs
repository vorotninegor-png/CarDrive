import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { openKeyboard } from './openrgb.mjs';

export function createBridge(html, connect = openKeyboard) {
  const sessions = new Map();
  let owner, keyboard, lastFrame = 0, opening;
  function restore() {
    const device = keyboard;
    keyboard = owner = undefined;
    if (device) try { device.close(); } catch { /* The device may already be disconnected. */ }
  }
  const watchdog = setInterval(() => { if (owner && Date.now() - lastFrame > 1100) restore(); }, 250);
  watchdog.unref();

  const server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    const respond = (status, ok, message) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok, message }));
    };
    if (req.headers.host !== host || req.socket.remoteAddress !== '127.0.0.1') {
      respond(403, false, 'Доступ разрешён только локальному клиенту.');
      return;
    }
    if (req.url === '/' && req.method === 'GET') {
      if (req.headers['sec-fetch-site'] === 'cross-site') {
        respond(403, false, 'Откройте адрес напрямую в браузере.');
        return;
      }
      const token = randomBytes(24).toString('hex');
      if (sessions.size >= 16) {
        const oldest = [...sessions.keys()].find(key => key !== owner);
        sessions.delete(oldest);
      }
      sessions.set(token, true);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'no-referrer' });
      res.end(html.replace('</head>', '<meta name="cardrive-rgb" content="' + token + '"></head>'));
      return;
    }
    const token = req.headers['x-cardrive-rgb'];
    if (req.url !== '/rgb' || req.method !== 'POST' || req.headers.origin !== 'http://' + host
      || req.headers['content-type'] !== 'application/json' || !sessions.has(token)) {
      respond(403, false, 'Клиент RGB не подтверждён.');
      return;
    }
    try {
      let raw = '';
      for await (const piece of req) {
        raw += piece;
        if (raw.length > 512) { respond(413, false, 'Слишком большой кадр.'); return; }
      }
      const body = JSON.parse(raw);
      if (body?.action === 'status' || body?.action === 'connect') {
        if (owner && owner !== token || opening) {
          respond(200, false, 'RGB уже используется другой вкладкой или подключается.');
          return;
        }
        if (owner === token && keyboard) {
          lastFrame = Date.now();
          respond(200, true, 'Подключено: ' + keyboard.name);
          return;
        }
        opening = { token, cancelled: false };
        const request = opening;
        let candidate;
        try { candidate = await connect(); } finally { opening = undefined; }
        if (body.action === 'connect' && !request.cancelled) {
          keyboard = candidate;
          owner = token;
          lastFrame = Date.now();
          respond(200, true, 'Подключено: ' + candidate.name);
        } else {
          candidate.close();
          respond(200, true, 'Совместимая клавиатура: ' + candidate.name);
        }
      } else if (body?.action === 'restore') {
        if (opening?.token === token) opening.cancelled = true;
        if (owner === token) restore();
        respond(200, true, 'Подсветка восстановлена.');
      } else if (body?.action === 'frame' && owner === token && keyboard) {
        const pixels = body.pixels;
        if (!Array.isArray(pixels) || pixels.length !== 8 || !pixels.every(rgb => Array.isArray(rgb) && rgb.length === 3
          && rgb.every(value => Number.isInteger(value) && value >= 0 && value <= 255))) {
          respond(400, false, 'Недопустимые значения подсветки.');
          return;
        }
        if (Date.now() - lastFrame >= 24) {
          keyboard.write(pixels);
          lastFrame = Date.now();
        }
        respond(200, true, 'Кадр передан.');
      } else respond(200, false, 'RGB отключено. Проверьте подключение ещё раз.');
    } catch (error) {
      if (owner === token) restore();
      const reason = error?.code === 'ECONNREFUSED' ? 'В OpenRGB не запущен локальный SDK-сервер (порт 6742).'
        : error instanceof SyntaxError ? 'Некорректный запрос RGB.' : error?.message || 'OpenRGB недоступен.';
      respond(200, false, reason);
    }
  });
  server.requestTimeout = 4000;
  server.headersTimeout = 4000;
  server.on('close', () => { clearInterval(watchdog); if (opening) opening.cancelled = true; restore(); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const html = await readFile(new URL('./CarDrive.html', import.meta.url), 'utf8');
  const server = createBridge(html);
  server.listen(0, '127.0.0.1', () => {
    const address = 'http://127.0.0.1:' + server.address().port + '/';
    console.log('CARDRIVE_RGB_URL=' + address);
    if (process.platform === 'win32' && process.argv.includes('--open')) {
      const child = spawn('explorer.exe', [address], { stdio: 'ignore', windowsHide: true });
      child.on('error', () => console.log('Откройте адрес в браузере.'));
      child.unref();
    }
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { server.close(); server.closeAllConnections(); });
}
