import { Driver } from './driver';
import { RoadCollision } from './road-collision';
import { boostPads } from './boost-pads';
import { safeBoost } from './boost-safety';
import { botController, drivingPlans, playerTelemetry, raceProgress, startLanes, type BotDifficulty } from './opponent';
import { vehicleContacts } from './vehicle-contacts';
import type { Network } from './network';
import type { Layout } from './track';

export const seats = [
  { color: 0x0064ff, gas: 'KeyW', brake: 'KeyS', caption: 'W / S', area: 'blue' },
  { color: 0xff0000, gas: 'ArrowUp', brake: 'ArrowDown', caption: '↑ / ↓', area: 'red' },
  { color: 0x00ff50, gas: 'KeyI', brake: 'KeyK', caption: 'I / K', area: 'green' },
  { color: 0xffd200, gas: 'KeyT', brake: 'KeyG', caption: 'T / G', area: 'yellow' },
] as const;

export const controlCodes = new Set<string>(seats.flatMap(({ gas, brake }) => [gas, brake]));

export interface LocalOptions {
  players: number;
  bots: number;
  laps: number;
  magnet: number;
  difficulty: BotDifficulty;
}

export function localRace(layout: Layout, network: Network, settings: LocalOptions, random = Math.random) {
  const { players, bots, laps, magnet, difficulty } = settings;
  if (!network.closed || players < 2 || players > 4 || players + bots > network.count || bots < 0) {
    throw new Error('Для заезда нужна замкнутая трасса со свободной дорожкой для каждого участника.');
  }
  const grid = startLanes(network.count, random);
  const collision = new RoadCollision(network.courses, network.flatShuffle && network.count > 1
    ? { course: network.base, piece: layout.pieces.length - 1 } : undefined);
  const cars = grid.slice(0, players + bots).map(lane => {
    const car = new Driver(network.courses, null, magnet, laps, lane, network.permutation, collision, random);
    car.autoRight = true;
    return car;
  });
  const boosts = boostPads(layout, random, index => safeBoost(network, index, magnet));
  const contacts = vehicleContacts(cars);
  const plans = bots ? drivingPlans(network.courses, magnet, network.permutation) : undefined;
  const telemetry = plans && difficulty === 'adaptive' ? cars.slice(0, players).map(() => playerTelemetry(plans)) : [];
  const controllers = plans ? cars.slice(players).map((_, i) => botController(plans, difficulty, i, random)) : [];
  const finishes = new Map<number, { place: number; time: number }>();
  const colors = cars.map((_, i) => i < players ? seats[i].color : [0xe783bd, 0xa293ff][i - players]);
  const stepTime = 1 / 120;
  let budget = 0, time = 0;

  return {
    cars, colors, boosts, finishes,
    get interpolation() { return this.done ? 1 : budget / stepTime; },
    get phase() { return time < 1 ? 'red' : time < 1.65 ? 'amber' : time < 1.98 ? 'green' : 'racing'; },
    get done() { return finishes.size === cars.length; },
    recover(index?: number) {
      if (index === undefined) cars.slice(0, players).forEach(car => car.recover());
      else cars[index]?.recover();
    },
    input(index: number, keys: ReadonlySet<string>) {
      return { gas: keys.has(seats[index].gas), brake: keys.has(seats[index].brake) };
    },
    place(index: number) {
      return finishes.get(index)?.place ?? finishes.size + 1 + cars.filter((car, i) => i !== index && !finishes.has(i)
        && (raceProgress(car) > raceProgress(cars[index]) || raceProgress(car) === raceProgress(cars[index]) && i < index)).length;
    },
    step(dt: number, keys: ReadonlySet<string>) {
      if (this.done) return;
      budget += Math.min(.075, Math.max(0, dt));
      while (budget >= stepTime) {
        budget -= stepTime;
        time += stepTime;
        if (time < 1.65) continue;
        for (const car of cars) car.capturePose();
        for (let i = 0; i < players; i++) {
          const car = cars[i];
          if (car.state === 'ready') car.state = 'driving';
          const commands = this.input(i, keys);
          car.step(commands, stepTime);
          telemetry[i]?.update(car, commands.brake, stepTime);
        }
        const skill = telemetry.length ? telemetry.reduce((total, human) => total + human.skill, 0) / telemetry.length : .5;
        controllers.forEach((control, i) => {
          const car = cars[players + i];
          if (car.state === 'ready') car.state = 'driving';
          const distance = raceProgress(car);
          const pressure = cars.slice(0, players).reduce((closest, human) => {
            if (human.state !== 'driving') return closest;
            const gap = (raceProgress(human) - distance) * car.course.length;
            return Math.abs(gap) < Math.abs(closest) ? gap : closest;
          }, 30);
          car.step(control(car, stepTime, skill, (1 - Math.min(1, Math.abs(pressure) / 30)) * Math.sign(pressure)), stepTime);
        });
        const completed = cars.flatMap((car, i) => car.state === 'finished' && !finishes.has(i) ? [{ i, time: car.elapsed }] : []);
        completed.sort((a, b) => a.time - b.time || a.i - b.i);
        for (const finish of completed) finishes.set(finish.i, { place: finishes.size + 1, time: finish.time });
        contacts();
        boosts.step(stepTime, cars);
        if (this.done) break;
      }
    },
  };
}
