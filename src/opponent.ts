import { JUMP_LIP, MIN_LAUNCH } from './jump';
import { Driver, pointIndex } from './driver';
import { BRAKE, G, MAX_SPEED, safeInterval } from './dynamics';
import type { Course } from './track';

const profiles = {
  easy: { pace: .49, reaction: .43, mistakes: .21, spread: .27 },
  medium: { pace: .73, reaction: .26, mistakes: .14, spread: .20 },
  hard: { pace: .88, reaction: .12, mistakes: .065, spread: .13 },
  adaptive: { pace: .76, reaction: .27, mistakes: .15, spread: .22 },
};
export type BotDifficulty = keyof typeof profiles;
export function botDifficulty(value: string | null): BotDifficulty {
  return value && Object.hasOwn(profiles, value) ? value as BotDifficulty : 'adaptive';
}
const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));
export const raceProgress = (driver: Driver) => driver.laps + driver.distance / Math.max(1, driver.course.length);

export function startLanes(count: number, random = Math.random) {
  const lanes = Array.from({ length: count }, (_, i) => i);
  for (let i = lanes.length - 1; i > 0; i--) {
    const other = Math.floor(random() * (i + 1));
    [lanes[i], lanes[other]] = [lanes[other], lanes[i]];
  }
  return lanes;
}

export function drivingPlans(courses: Course[], magnet: number, shift: number | readonly number[]) {
  const lanes = courses.map(course => Float32Array.from(course.points,
    point => Math.min(MAX_SPEED ** 2, safeInterval(point, magnet).max)));
  const braking = courses.map(course => Float32Array.from(course.points,
    point => Math.max(4, BRAKE * .76 + G * point.forward.y - (point.boost ?? 0))));
  // The second pass propagates braking constraints across the lap seam.
  for (let pass = 0; pass < 2; pass++) for (const [lane, course] of courses.entries()) {
    const target = lanes[lane];
    if (!target.length) continue;
    const next = lanes[typeof shift === 'number' ? (lane + shift) % lanes.length : shift[lane]];
    target[target.length - 1] = Math.min(target[target.length - 1], next[0]);
    for (let i = target.length - 2; i >= 0; i--) {
      const ds = course.points[i + 1].s - course.points[i].s;
      target[i] = Math.min(target[i], target[i + 1] + 2 * braking[lane][i] * ds);
    }
  }
  const reference = courses.map((course, lane) => {
    const time = new Float32Array(course.points.length);
    for (let i = 1; i < time.length; i++) {
      time[i] = time[i - 1] + (course.points[i].s - course.points[i - 1].s)
        / Math.max(1, .83 * Math.sqrt(lanes[lane][i - 1]));
    }
    return time;
  });
  return { lanes, reference };
}
type Plans = ReturnType<typeof drivingPlans>;

export function playerTelemetry(plans: Plans) {
  let elapsed = 0, sample = 0, speed = 0, max = 0, brakes = 0, crashes = 0, risk = 0, corners = 0, variation = 0;
  let lastSpeed = 0, wasBraking = false, wasCrashed = false, lastPiece = -1, lastLap = 0, lastLane = 0;
  let segmentStart = 0, segmentReference = 0, segmentPace = .65, lapPace = .65, lapStartedAt = 0;
  let skill = .5;
  return {
    get skill() { return skill; },
    update(driver: Driver, brake: boolean, dt: number) {
      if (driver.state === 'ready' || driver.state === 'finished') return;
      elapsed += dt;
      if (brake && !wasBraking) brakes++;
      wasBraking = brake;
      const crashed = driver.state === 'crashed';
      if (crashed && !wasCrashed) crashes++;
      wasCrashed = crashed;
      sample += dt;
      if (sample < .12) return;
      const index = pointIndex(driver.course, driver.distance);
      const point = driver.course.points[index];
      const reference = plans.reference[driver.lapLane];
      const clock = reference[index];
      const v = crashed ? 0 : driver.speed;
      speed += v * sample;
      max = Math.max(max, v);
      variation += Math.abs(lastSpeed - v);
      lastSpeed = v;
      if (point.curvature.lengthSq() > .0001) { corners++; risk += Math.max(0, driver.risk - .55); }
      if (lastPiece === -1 || point.piece !== lastPiece || driver.laps !== lastLap) {
        if (lastPiece >= 0) {
          const crossed = driver.laps !== lastLap;
          const expected = crossed ? (plans.reference[lastLane].at(-1) ?? 0) - segmentReference : clock - segmentReference;
          if (expected > .15) segmentPace += (clamp(expected / Math.max(.15, elapsed - segmentStart)) - segmentPace) * .22;
          if (crossed) {
            const lapEnd = elapsed - driver.lapTime;
            const measured = Math.max(.15, lapEnd - lapStartedAt);
            lapPace += (clamp((plans.reference[lastLane].at(-1) ?? 0) / measured) - lapPace) * .4;
            lapStartedAt = lapEnd;
          }
        }
        lastPiece = point.piece;
        lastLap = driver.laps;
        lastLane = driver.lapLane;
        segmentStart = elapsed;
        segmentReference = clock;
      }
      const average = speed / elapsed;
      const pace = clamp(average / 25);
      const control = clamp(1 - crashes * 17 / elapsed - variation / elapsed / 9 - risk / Math.max(1, corners));
      const braking = clamp(1 - Math.max(0, brakes * 60 / elapsed - 16) / 65);
      const estimate = clamp(.34 * pace + .13 * (max / MAX_SPEED) + .19 * control
        + .05 * braking + .17 * segmentPace + .12 * lapPace);
      if (elapsed > 3) skill += (estimate - skill) * (1 - Math.exp(-sample / 9));
      sample = 0;
    },
  };
}

export function botController(plans: Plans, difficulty: BotDifficulty, index: number, random = Math.random) {
  const profile = profiles[difficulty];
  // Stable preferences distinguish an early braker, a late braker and a consistent driver.
  const style = [{ pace: -.018, anticipation: 1.25 }, { pace: .025, anticipation: .72 }, { pace: 0, anticipation: 1 }][index % 3];
  let reaction = (index + random()) * .075, recovering = 0, mistake = 0, deviation = 0, pace = profile.pace;
  let controls = { gas: false, brake: false };
  const incidents = new Map<number, { count: number; landing: boolean }>();
  return (driver: Driver, dt: number, skill: number, competition: number) => {
    if (driver.state === 'finished') return { gas: false, brake: false };
    if (driver.state === 'crashed') {
      if (recovering === 0) {
        const crashPoint = driver.course.points[pointIndex(driver.course, driver.distance)];
        const prior = incidents.get(crashPoint.piece);
        incidents.set(crashPoint.piece, { count: Math.min(3, 1 + (prior?.count ?? 0)),
          landing: !!prior?.landing || driver.reason === 'Приземление мимо направляющей' });
      }
      recovering += dt;
      if (recovering > 1.4 + profile.reaction + index * .06) { driver.recover(); recovering = 0; }
      controls = { gas: false, brake: false };
      reaction = 0;
      return controls;
    }
    const adaptive = difficulty === 'adaptive';
    const desired = adaptive ? .59 + .38 * skill : profile.pace;
    pace += (desired - pace) * (1 - Math.exp(-dt / 3));
    reaction -= dt;
    mistake = Math.max(0, mistake - dt);
    if (reaction > 0) return controls;
    const delay = (adaptive ? .43 - skill * .31 : profile.reaction) * (.78 + random() * .45);
    reaction = delay;
    const course = driver.course;
    const current = pointIndex(course, driver.distance);
    const point = course.points[current];
    const speedLimits = plans.lanes[driver.lapLane];
    const lookahead = driver.speed * delay * style.anticipation + 1;
    const forecast = pointIndex(course, Math.min(course.length, driver.distance + lookahead));
    const local = Math.sqrt(speedLimits[current]);
    const predicted = Math.sqrt(speedLimits[forecast]);
    const brakingZone = predicted < local - .25 || point.curvature.lengthSq() > .00009;
    if (brakingZone && mistake === 0 && random() < profile.mistakes * delay * (1 + Math.abs(competition))) {
      mistake = .65 + random() * 1.1;
      deviation = (random() < .53 ? 1 : -1) * profile.spread * (.75 + random() * .65);
    }
    const approach = pointIndex(course, Math.min(course.length, driver.distance + driver.speed * .8 + 6));
    const here = incidents.get(point.piece), ahead = incidents.get(course.points[approach].piece);
    const prior = Math.max(here?.count ?? 0, ahead?.count ?? 0);
    const tempo = pace + style.pace + competition * .032 + (random() - .5) * .032 - prior * .10;
    const intended = predicted * (tempo + (mistake > 0 ? deviation : 0));
    const careful = here?.landing || ahead?.landing ? Math.min(6, intended) : intended;
    const runUp = point.stunt && point.t <= JUMP_LIP;
    const target = clamp(runUp ? Math.max(MIN_LAUNCH + 4, careful) : careful, Math.min(1.1, predicted), MAX_SPEED);
    controls = { gas: driver.speed < target - .24, brake: driver.speed > target + .38 };
    return controls;
  };
}
