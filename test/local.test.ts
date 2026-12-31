import { expect, it } from 'vitest';
import { buildTrack } from '../src/generator';
import { localRace, seats } from '../src/local-race';
import { keyboardLights, type LightState } from '../src/rgb-effects';

const combinations = [[2, 0], [2, 1], [2, 2], [3, 0], [3, 1], [4, 0]];
it('seats all supported groups, uses distinct physical keys, and checks finishes independently', () => {
  for (const [players, bots] of combinations) {
    const { layout, network } = buildTrack(20, 2, players + bots, 75, 41435);
    const race = localRace(layout, network, { players, bots, laps: 1, magnet: 75, difficulty: 'adaptive' }, () => .99);
    expect(new Set(race.cars.map(car => car.lapLane)).size).toBe(players + bots);
    const keys = new Set<string>(seats.slice(0, players).map(seat => seat.gas));
    while (race.phase === 'red') race.step(.05, keys);
    expect(race.cars.every(car => car.speed === 0)).toBe(true);
    for (let t = 0; t < 20; t++) race.step(.05, keys);
    expect(race.cars.slice(0, players).every(car => car.speed > 0)).toBe(true);
    keys.add(seats[0].brake);
    for (let t = 0; t < 7; t++) race.step(.05, keys);
    expect(race.cars[0].speed).toBeLessThan(race.cars[1].speed);
    keys.delete(seats[0].brake);
    for (const car of race.cars) car.distance = Math.min(car.distance, 1);
    const first = race.cars[0];
    first.distance = first.course.length - .02;
    first.speed = 12;
    race.step(.025, keys);
    expect(race.finishes.get(0)?.place).toBe(1);
    expect(race.done).toBe(false);
    for (const car of race.cars.slice(1)) { car.distance = car.course.length - .015; car.speed = 12; }
    race.step(.030, keys);
    expect(race.done).toBe(true);
    expect(new Set([...race.finishes.values()].map(result => result.place)).size).toBe(players + bots);
  }
});

const base: LightState = { speed: 0, risk: 0, gas: false, brake: false, boost: false, flying: false, crashed: false, recovering: false };
const options = { brightness: 1, smooth: false, flash: false };
it('renders fixed pairs and RGB event priorities with an independent effect per player', () => {
  const rgb = keyboardLights();
  const ref = rgb(2, 'setup', [], 1, options);
  expect(ref).toEqual([[0,100,255], [0,100,255], [255,0,0], [255,0,0], ...Array.from({ length: 4 }, () => [0,0,0])]);
  const run = (player: Partial<LightState>, t: number) => rgb(2, 'racing', [{ ...base, ...player }, base], t, options);
  const other = run({}, 2).slice(2);
  expect(run({ gas: true, speed: 20, brake: true }, 3)[1][2]).toBeLessThan(run({}, 3.1)[1][2]);
  expect(run({ flying: true }, 4)[0][0]).toBeGreaterThan(0);
  expect(run({ boost: true, speed: 50 }, 5)[0][1]).toBeGreaterThan(170);
  expect(run({ boost: true, risk: .55 }, 5.1)[0][1]).toBeGreaterThan(170);
  expect(run({ boost: true, risk: .99 }, 5.2)[0][1]).toBeLessThan(170);
  expect(run({ crashed: true }, 6)[0][0]).toBeGreaterThan(100);
  expect(run({ crashed: true }, 6.8)[0][0]).toBe(0);
  expect(run({ recovering: true }, 7)[0][2]).toBeLessThan(80);
  expect(run({ place: 1, crashed: true }, 8)[0][1]).toBeGreaterThan(115);
  expect(run({ place: 2 }, 9)[0]).toEqual([207,225,239]);
  expect(run({ place: 3 }, 10)[0]).toEqual([210,110,48]);
  expect(run({ place: 4 }, 11)[0][2]).toBeLessThan(100);
  expect(run({ risk: .7 }, 12).slice(2)).toEqual(other);
  expect(rgb(3, 'red', [], 13, options)[4]).toEqual([255,0,0]);
  expect(rgb(4, 'amber', [], 14, options)[6]).toEqual([255,190,0]);
  expect(rgb(2, 'green', [], 15, options)[0]).toEqual([8,255,38]);
});
