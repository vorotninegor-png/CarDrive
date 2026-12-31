import { createConnection } from 'node:net';

// OpenRGB SDK protocol 4. The game uses only the local keyboard's active direct mode.
const VERSION = 50, NAME = 51, COUNT = 0, DATA = 1, DEVICE_LIST = 100, UPDATE = 1050;
const keyboardType = 5;
const keys = [
  ['w'], ['s'], ['up', 'uparrow', 'arrowup', 'cursorup'], ['down', 'downarrow', 'arrowdown', 'cursordown'],
  ['i'], ['k'], ['t'], ['g'],
];
const uint = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };

export function parseKeyboard(buffer, version) {
  let at = 0;
  const take = n => {
    if (at + n > buffer.length) throw new Error('Неполное описание устройства OpenRGB.');
    const part = buffer.subarray(at, at + n);
    at += n;
    return part;
  };
  const u16 = () => take(2).readUInt16LE();
  const u32 = () => take(4).readUInt32LE();
  const nameString = () => take(u16()).toString('utf8').replace(/\0$/, '');
  u32();
  if (u32() !== keyboardType) return null;
  const name = nameString();
  if (version >= 1) nameString();
  for (let i = 0; i < 4; i++) nameString();
  const modes = u16(), active = u32();
  let mode = '';
  for (let i = 0; i < modes; i++) {
    const label = nameString();
    if (i === active) mode = label;
    take(version >= 3 ? 48 : 36);
    take(4 * u16());
  }
  if (!/^direct(?:\s|$)/i.test(mode)) return { name, ready: false };
  const zones = u16();
  for (let i = 0; i < zones; i++) {
    nameString();
    take(16);
    take(u16());
    if (version >= 4) {
      const segments = u16();
      for (let j = 0; j < segments; j++) { nameString(); take(12); }
    }
  }
  const count = u16();
  const labels = Array.from({ length: count }, () => {
    const label = nameString();
    take(4);
    return label.toLowerCase().replace(/^(?:key|keyboard)\s*[:_ -]\s*/, '').replace(/[^a-z0-9]/g, '');
  });
  const colors = Buffer.from(take(4 * u16()));
  const indices = keys.map(aliases => labels.findIndex(label => aliases.includes(label)));
  return { name, ready: count >= 8 && colors.length === count * 4 && indices.every(index => index >= 0), colors, indices };
}

export async function openKeyboard(port = 6742) {
  const socket = createConnection({ host: '127.0.0.1', port });
  let pending, buffer = Buffer.alloc(0), stopped = false, id = -1, device, dirty = false;
  const fail = error => {
    stopped = true;
    pending?.reject(error);
    pending = undefined;
    socket.destroy();
  };
  socket.on('error', fail);
  socket.on('close', () => fail(new Error('Соединение с OpenRGB разорвано.')));
  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 16) {
      const len = buffer.readUInt32LE(12);
      if (buffer.toString('ascii', 0, 4) !== 'ORGB' || len > 1024 * 1024) {
        fail(new Error('OpenRGB вернул неизвестный пакет.'));
        return;
      }
      if (buffer.length < 16 + len) return;
      const code = buffer.readUInt32LE(8), index = buffer.readUInt32LE(4);
      const payload = buffer.subarray(16, 16 + len);
      buffer = buffer.subarray(16 + len);
      if (code === DEVICE_LIST) {
        fail(new Error('Список устройств изменился. Повторите подключение.'));
        return;
      }
      if (pending?.code === code && pending.index === index) {
        const current = pending;
        pending = undefined;
        current.resolve(payload);
      }
    }
  });
  function send(index, code, data = Buffer.alloc(0)) {
    if (stopped) throw new Error('OpenRGB недоступен.');
    const header = Buffer.alloc(16);
    header.write('ORGB');
    header.writeUInt32LE(index, 4);
    header.writeUInt32LE(code, 8);
    header.writeUInt32LE(data.length, 12);
    socket.write(Buffer.concat([header, data]));
  }
  function ask(index, code, data) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(new Error('OpenRGB не отвечает. Включите локальный SDK-сервер.')), 1200);
      pending = { index, code, resolve(value) { clearTimeout(timer); resolve(value); },
        reject(error) { clearTimeout(timer); reject(error); } };
      try { send(index, code, data); } catch (error) { fail(error); }
    });
  }
  try {
    const version = Math.min(4, (await ask(0, VERSION, uint(4))).readUInt32LE());
    if (version < 1) throw new Error('Требуется OpenRGB с SDK версии 1 или новее.');
    send(0, NAME, Buffer.from('CarDrive RGB\0'));
    const count = Math.min(64, (await ask(0, COUNT)).readUInt32LE());
    for (let i = 0; i < count; i++) {
      const candidate = parseKeyboard(await ask(i, DATA, uint(version)), version);
      if (candidate?.ready) { id = i; device = candidate; break; }
    }
    if (!device) throw new Error('Подходящая клавиатура не найдена. В OpenRGB нужен режим Direct и восемь доступных клавиш.');
  } catch (error) {
    socket.destroy();
    throw error;
  }
  function writeColors(colors) {
    const data = Buffer.alloc(6 + colors.length);
    data.writeUInt32LE(data.length, 0);
    data.writeUInt16LE(colors.length / 4, 4);
    colors.copy(data, 6);
    send(id, UPDATE, data);
  }
  return {
    name: device.name,
    write(pixels) {
      if (stopped) throw new Error('Клавиатура или OpenRGB отключены.');
      if (socket.writableLength > 8192) return;
      const colors = Buffer.alloc(device.colors.length);
      for (const [i, pixel] of pixels.entries()) {
        for (let channel = 0; channel < 3; channel++) colors[4 * device.indices[i] + channel] = pixel[channel];
      }
      writeColors(colors);
      dirty = true;
    },
    close() {
      if (!stopped && dirty) writeColors(device.colors);
      socket.end();
    },
  };
}
