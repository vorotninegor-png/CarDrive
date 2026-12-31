import { once } from 'node:events';
import { createServer, type Socket } from 'node:net';
import { expect, it } from 'vitest';
import { createBridge } from '../CarDrive-RGB.mjs';
import { openKeyboard } from '../openrgb.mjs';

const word = (n: number) => { const result = Buffer.alloc(2); result.writeUInt16LE(n); return result; };
const uint = (n: number) => { const result = Buffer.alloc(4); result.writeUInt32LE(n); return result; };
const string = (s: string) => Buffer.concat([word(Buffer.byteLength(s) + 1), Buffer.from(s + '\0')]);
const palette = Array.from({ length: 8 }, (_, i) => [i * 20, 10, 200]);
const initial = Buffer.from(Array.from({ length: 32 }, (_, i) => 4 + i));
const description = Buffer.concat([uint(0), uint(5), string('Keyboard test'), string('Test Vendor'),
  string(''), string(''), string(''), string(''), word(1), uint(0), string('Direct'), Buffer.alloc(48), word(0),
  word(0), word(8), ...['W', 'S', 'Arrow Up', 'Arrow Down', 'I', 'K', 'T', 'G'].flatMap(s => [string(s), uint(0)]),
  word(8), initial]);

it('authenticates the local client, routes only eight colors and restores the SDK snapshot', async () => {
  const frames: Buffer[] = [];
  let latest: Socket | undefined;
  const sdk = createServer(socket => {
    latest = socket;
    let buffer = Buffer.alloc(0);
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 16 && buffer.length >= 16 + buffer.readUInt32LE(12)) {
        const header = Buffer.from(buffer.subarray(0, 16)), size = header.readUInt32LE(12), command = header.readUInt32LE(8);
        const payload = buffer.subarray(16, 16 + size);
        buffer = buffer.subarray(16 + size);
        if (command === 1050) frames.push(Buffer.from(payload.subarray(6)));
        const reply = command === 50 ? uint(4) : command === 0 ? uint(1) : command === 1 ? description : undefined;
        if (reply) {
          header.writeUInt32LE(reply.length, 12);
          socket.write(Buffer.concat([header, reply]));
        }
      }
    });
  }).listen(0, '127.0.0.1');
  await once(sdk, 'listening');
  const bridge = createBridge('<head></head>', () => openKeyboard((sdk.address() as { port: number }).port))
    .listen(0, '127.0.0.1');
  await once(bridge, 'listening');
  const url = 'http://127.0.0.1:' + (bridge.address() as {port: number}).port;
  try {
    const page = await fetch(url).then(result => result.text());
    const token = /content="([a-f0-9]+)"/.exec(page)![1];
    const send = (action: string, origin = url, pixels = palette) => fetch(url + '/rgb', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-CarDrive-RGB': token },
      body: JSON.stringify({ action, pixels }),
    });
    expect((await send('connect', 'https://external.invalid')).status).toBe(403);
    expect((await (await send('status')).json()).ok).toBe(true);
    expect(frames).toHaveLength(0);
    expect((await (await send('connect')).json()).ok).toBe(true);
    expect((await send('frame', url, [[1, 2, 3]])).status).toBe(400);
    await new Promise(resolve => setTimeout(resolve, 32));
    expect((await (await send('frame')).json()).ok).toBe(true);
    await expect.poll(() => frames.length).toBe(1);
    expect([...frames[0]].filter((_, i) => i % 4 !== 3)).toEqual(palette.flat());
    await send('restore');
    await expect.poll(() => frames.length).toBe(2);
    expect(frames[1]).toEqual(initial);
    expect((await (await send('frame')).json()).ok).toBe(false);
    await send('connect');
    await new Promise(resolve => setTimeout(resolve, 32));
    await send('frame');
    await expect.poll(() => frames.length, { timeout: 2400 }).toBe(4);
    expect(frames[3]).toEqual(initial);
    expect((await (await send('connect')).json()).ok).toBe(true);
    latest?.destroy();
    await new Promise(resolve => setTimeout(resolve, 40));
    expect((await (await send('frame')).json()).ok).toBe(false);
  } finally {
    bridge.close();
    bridge.closeAllConnections();
    sdk.close();
  }
});
