
import type { TrackPoint } from './track';

export const G = 10, SIDE_GRIP = 12.8, MASS = 1, MAX_MAGNET_FORCE = 40;
export const MAX_SPEED = 150 / 3.6, DRIVE = 9, BRAKE = 14, DRAG = .0036;
export const riskChances = [0, .1, .3, .5] as const;
export function riskBand(risk: number) { return risk >= .92 ? 3 : risk >= .76 ? 2 : risk >= .56 ? 1 : 0; }
const CRAWL = 4 ** 2;
const CRUISE = 12 ** 2;
const SLOPE_ASSIST = 4;
function latch(v2: number) {
  return Math.max(0, Math.min(1, (CRUISE - v2) / (CRUISE - CRAWL)));
}

export function motor(speed: number) { return DRIVE + SLOPE_ASSIST * latch(speed * speed); }
export function adhesion(magnet: number, mass = MASS) {
  const normal = MAX_MAGNET_FORCE * Math.max(0, Math.min(magnet, 100)) / 100;
  return { normal, lateral: mass * SIDE_GRIP + .43 * normal };
}
export function loads(point: TrackPoint, speed: number, mass = MASS) {
  const v2 = speed * speed;
  return { sideways: mass * Math.abs(v2 * point.curvature.dot(point.right) + G * point.right.y),
    normal: mass * (v2 * point.curvature.dot(point.up) + G * point.up.y) };
}
const keeper = { normal: MASS * 17, lateral: MASS * 8.5 };
export function margin(point: TrackPoint, speed: number, magnet: number) {
  const v2 = speed * speed;
  const limit = adhesion(magnet);
  const guide = latch(v2);
  const gravity = MASS * G * point.up.y;
  const vertical = MASS * v2 * point.curvature.dot(point.up);
  const normalHold = limit.normal + keeper.normal * guide + Math.max(0, gravity) + Math.max(0, vertical);
  const normalPush = Math.max(0, -gravity) + Math.max(0, -vertical);
  const lateralHold = limit.lateral + keeper.lateral * guide;
  const lateralPush = loads(point, speed).sideways;
  const normalRisk = normalPush / Math.max(1e-6, normalHold);
  const lateralRisk = lateralPush / lateralHold;
  const normal = normalRisk > lateralRisk;
  const hold = normal ? normalHold : lateralHold;
  const push = normal ? normalPush : lateralPush;
  const risk = Math.max(normalRisk, lateralRisk);
  if (point.guided) return { risk: 0, excess: 0, detaching: false, hold: Math.max(hold, push), push, normal, atLimit: false };
  const excess = (push - hold) / Math.max(1, hold);
  return { risk, excess, detaching: normal && push > hold, hold, push, normal,
    atLimit: hold - push <= Math.max(.05, hold * .02) && push <= hold };
}

export function safeInterval(point: TrackPoint, magnet = 50, green = false) {
  if (point.guided) return { min: 0, max: MAX_SPEED ** 2 };
  const limit = adhesion(magnet);
  const lateral = point.curvature.dot(point.right);
  const normal = point.curvature.dot(point.up);
  const weight = G * point.up.y;
  const verticalIn = Math.max(0, normal), verticalOut = Math.max(0, -normal);
  const limitRatio = green ? .535 : 1;
  let best = 0;
  for (const [lower, upper] of [[0, CRAWL], [CRAWL, CRUISE], [CRUISE, MAX_SPEED ** 2]]) {
    const gradient = (latch(upper) - latch(lower)) / (upper - lower);
    const offset = latch(lower) - lower * gradient;
    let min = lower, max = upper;
    function constrain(factor: number, bound: number) {
      if (factor > 1e-7) max = Math.min(max, bound / factor);
      else if (factor < -1e-7) min = Math.max(min, bound / factor);
      else if (bound < 0) max = -1;
    }
    const guide = keeper.lateral * limitRatio / MASS;
    const sideways = limit.lateral * limitRatio / MASS + guide * offset;
    constrain(lateral - guide * gradient, sideways - G * point.right.y);
    constrain(-lateral - guide * gradient, sideways + G * point.right.y);
    const normalGuide = keeper.normal / MASS;
    constrain(verticalOut - limitRatio * (verticalIn + normalGuide * gradient),
      limitRatio * (limit.normal / MASS + Math.max(0, weight) + normalGuide * offset) - Math.max(0, -weight));
    if (min > best + 1e-5 || max < min - 1e-5) break;
    best = Math.max(best, max);
    if (max < upper - 1e-5) break;
  }
  return { min: 0, max: best };
}

export function isDriveable(points: TrackPoint[], magnet = 50, green = false) {
  if (points.length < 2) return false;
  // A low-speed route is calculated on individual rails. A zero-width window is rejected.
  for (const point of points) if (safeInterval(point, magnet, green).max < 1.1) return false;
  return true;
}
