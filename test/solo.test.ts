import { expect, it } from 'vitest';
import { Driver } from '../src/driver';
import { MAX_SPEED } from '../src/dynamics';
import { buildTrack } from '../src/generator';
import { compileLayout } from '../src/network';
import { botController, botDifficulty, drivingPlans, playerTelemetry, startLanes, type BotDifficulty } from '../src/opponent';
import { crossingContacts } from '../src/crossing';
import { stockPiece } from '../src/stock';
import { RoadCollision } from '../src/road-collision';

const dt = 1 / 120;
const seeded = (seed: number) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

it('draws unique starting rails and reaches each grid permutation', () => {
  for (const n of [1, 2, 3, 4]) {
    const random = seeded(1976);
    const draws = Array.from({ length: 400 }, () => startLanes(n, random));
    for (const draw of draws) expect(draw.slice().sort()).toEqual(Array.from({ length: n }, (_, i) => i));
    expect(new Set(draws.map(draw => draw.join())).size).toBe([1, 2, 6, 24][n - 1]);
  }
});

it('puts one flat crossing before the finish and cycles through every lane', () => {
  for (const count of [2, 3, 4]) {
    const { layout, network } = buildTrack(28, 3, count, 50, 6187);
    const last = layout.pieces.length - 1;
    expect(layout.pieces.filter(p => p.kind === 'shuffle')).toHaveLength(1);
    expect(layout.pieces[last].kind).toBe('shuffle');
    expect(network.closed).toBe(true);
    expect(network.shift).toBe(count - 1);
    for (const [lane, route] of network.courses.entries()) {
      const destination = (lane + count - 1) % count;
      expect(route.points.at(-1)?.lane).toBe(destination);
      expect(route.points.at(-1)?.position.distanceTo(network.courses[destination].points[0].position)).toBeLessThan(.001);
      for (const point of route.points.slice(route.offsets[last])) {
        expect(point.position.y).toBeCloseTo(0);
        expect(point.up.y).toBeCloseTo(1);
      }
    }
    expect(compileLayout({ ...layout, pieces: [layout.pieces[0], stockPiece('shuffle'), ...layout.pieces.slice(1)] }).issue).toContain('одно перемешивание');
  }
  expect(buildTrack(28, 3, 1, 50, 6187).layout.pieces.some(p => p.kind === 'shuffle')).toBe(false);
});

it('resolves a physical impact at the crossing and leaves separated cars alone', () => {
  const net = compileLayout({ name: 'Пересечение', pieces: [stockPiece('shuffle')], lanes: 2 }, false);
  const a = new Driver(net.courses, null, 50, 2, 0);
  const b = new Driver(net.courses, null, 50, 2, 1);
  a.state = b.state = 'driving';
  a.speed = 14; b.speed = 6;
  const contacts = crossingContacts([a, b], 0);
  contacts(dt);
  expect([a.speed, b.speed]).toEqual([14, 6]);
  a.distance = net.courses[0].length / 2 - .65;
  b.distance = net.courses[1].length / 2 + .65;
  const start = [a.distance, b.distance];
  contacts(dt);
  expect(a.speed).toBeLessThan(14);
  expect(b.speed).toBeGreaterThan(6);
  expect([a.distance, b.distance]).toEqual(start);
  expect([a.state, b.state]).toEqual(['driving', 'driving']);
});

it('finishes genuine races with four bot levels, adapting to different driving styles', () => {
  const { network, layout } = buildTrack(12, 2, 2, 50, 5328);
  const plans = drivingPlans(network.courses, 50, network.shift);
  const hull = new RoadCollision(network.courses, { course: network.base, piece: layout.pieces.length - 1 });
  expect(botDifficulty(null)).toBe('adaptive');
  function race(difficulty: BotDifficulty, target: number) {
    const player = new Driver(network.courses, null, 50, 2, 0, network.shift, hull, seeded(523));
    const rival = new Driver(network.courses, null, 50, 2, 1, network.shift, hull, seeded(485));
    player.autoRight = true;
    player.state = rival.state = 'driving';
    const telemetry = playerTelemetry(plans);
    const drive = botController(plans, difficulty, 1, seeded(845));
    let crashes = 0, overtakes = 0, priorLead = false;
    for (let tick = 0; tick < 120 * 420; tick++) {
      const braking = player.speed > target + .35;
      player.step({ gas: player.speed < target, brake: braking }, dt);
      telemetry.update(player, braking, dt);
      const before = rival.state;
      rival.step(drive(rival, dt, telemetry.skill, 0), dt);
      if (before !== 'crashed' && rival.state === 'crashed') crashes++;
      if (rival.laps < 2 && player.laps < 2) {
        const lead = rival.laps + rival.distance / rival.course.length > player.laps + player.distance / player.course.length;
        if (lead && !priorLead && player.distance > 2) overtakes++;
        priorLead = lead;
      }
      if (rival.speed > MAX_SPEED) throw new Error('Бот превысил физический предел скорости.');

      if (rival.laps === 2 && player.laps === 2) break;
    }
    expect(rival.laps, difficulty).toBe(2);
    expect(player.laps).toBe(2);
    return { player: player.elapsed, bot: rival.elapsed, skill: telemetry.skill, crashes, overtakes };
  }
  const easy = race('easy', 19);
  const medium = race('medium', 19);
  const hard = race('hard', 19);
  const learner = race('adaptive', 8);
  const veteran = race('adaptive', 19);
  expect(easy.bot).toBeGreaterThan(medium.bot);
  expect(medium.bot).toBeGreaterThan(hard.bot);
  expect(learner.bot).toBeLessThan(learner.player);
  expect(veteran.skill).toBeGreaterThan(learner.skill + .1);
  expect(veteran.bot).toBeLessThan(learner.bot);
  expect(easy.player).toBeLessThan(easy.bot);
  expect(learner.overtakes).toBeGreaterThan(0);
  expect(easy.crashes + medium.crashes + hard.crashes + learner.crashes + veteran.crashes).toBeGreaterThan(0);
}, 15_000);
