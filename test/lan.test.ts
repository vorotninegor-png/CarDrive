import { expect, it } from 'vitest';
import { buildTrack } from '../src/generator';
import { LanRoom } from '../src/lan/room';
import type { DriverState, LanEvent, Lobby, RaceFrame } from '../src/lan/protocol';

it('keeps four authoritative cars synchronized through a reconnect and a full race', () => {
  const members = Array.from({ length: 4 }, (_, i) => ({ player: 'p' + i, token: 't' + i }));
  const layout = buildTrack(28, 2, 4, 50, 8731).layout;
  let now = 100;
  const room = new LanRoom(members[0], 'Хост', layout, now);
  const lobbies: (Lobby | undefined)[] = [];
  const frames: (RaceFrame | undefined)[] = [];
  const listener = (i: number) => (event: LanEvent) => {
    if (event.type === 'lobby') lobbies[i] = event.data;
    if (event.type === 'race') frames[i] = event.data;
  };
  members.slice(1).forEach((player, i) => room.join(player, 'Игрок ' + i, now));
  const links = members.map(({ token }, i) => room.attach(token, listener(i), now));
  expect(() => room.join({ player: '5', token: '5' }, 'Лишний', now)).toThrow('дорожек');
  expect(() => room.command('t1', { type: 'start' }, now)).toThrow('хост');
  room.command('t0', { type: 'track', layout: { ...layout, name: 'Проверочная' } }, now);
  room.command('t0', { type: 'settings', settings: { laps: 2, magnet: 100, autoRight: true } }, now);
  expect(lobbies[3]?.track.name).toBe('Проверочная');
  expect(room.track('t2').pieces).toEqual(layout.pieces);
  members.forEach(({ token }) => room.command(token, { type: 'ready', ready: true }, now));
  room.command('t0', { type: 'start' }, now);
  expect(frames[1]?.phase).toBe('countdown');
  expect(frames[1]?.drivers.map(p => p.lane)).toEqual([0, 1, 2, 3]);

  let sequence = 0;
  let recoveredSpeed = 0;
  let resumed = false;
  let seenLapTransition = false;
  for (let frame = 0; frame < 12000 && frames[0]?.phase !== 'finished'; frame++) {
    now += 50;
    if (frame === 240) links[2]();
    if (frame === 270) {
      expect(lobbies[0]?.members[2].connected).toBe(false);
      recoveredSpeed = frames[0]!.drivers[2].speed;
      room.attach('t2', listener(2), now);
      expect(frames[2]?.drivers[2].elapsed).toBeGreaterThan(0);
    }
    const players = frames[0]?.drivers ?? [];
    for (const [i, p] of players.entries()) {
      if (i === 2 && frame >= 240 && frame < 270) continue;
      const target = 11 - i * .15;
      room.command(members[i].token, { type: 'input', seq: ++sequence, gas: p.speed < target, brake: p.speed > target + .35, recover: false }, now);
    }
    room.advance(now);
    if (frame > 270 && (frames[0]?.drivers[2]?.speed ?? 0) > recoveredSpeed + .5) resumed = true;
    if (frames[0]?.drivers.some(d => d.laps === 1 && d.lapLane !== members.findIndex(p => p.player === d.id))) seenLapTransition = true;
  }
  expect(resumed).toBe(true);
  expect(seenLapTransition).toBe(true);
  expect(frames[0]?.phase).toBe('finished');
  const results = frames[0]!.drivers;
  expect(results.map(d => d.place).sort()).toEqual([1, 2, 3, 4]);
  for (const frame of frames) expect(frame?.drivers).toEqual(results);
  expect(results.every((d: DriverState) => d.laps === 2 && d.elapsed > 0 && d.best !== null && d.position.every(Number.isFinite))).toBe(true);
});
