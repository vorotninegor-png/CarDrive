import { CAR_HEIGHT, JUMP_RUNOUT, integrateFlight } from './jump';

import { Matrix4, Quaternion, Vector3 } from 'three';
import type { RoadCollision, Hit } from './road-collision';
import type { Course, TrackPoint } from './track';
import { BRAKE, DRAG, motor, G, MAX_SPEED, loads, margin, riskBand, riskChances, safeInterval } from './dynamics';
export type DrivingState = 'ready' | 'driving' | 'crashed' | 'finished';
export type Controls = { gas: boolean; brake: boolean };

export function pointIndex(course: Course, distance: number) {
  let low = 0, high = course.points.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >>> 1;
    if (course.points[middle].s <= distance) low = middle;
    else high = middle;
  }
  return low;
}

export const forces = loads;

export class Driver {
  speed = 0;
  distance = 0;
  laps = 0;
  elapsed = 0;
  lapTime = 0;
  best: number | null;
  state: DrivingState = 'ready';
  reason = '';
  risk = 0;
  lapLane = 0;
  get course() { return this.lanes[this.lapLane]; }
  private readonly lanes: Course[];
  aheadRisk = 0;
  braking = false;
  balance: ReturnType<typeof margin> | null = null;
  private fallTime = 0;
  private judgedPiece = -1;
  private judgedLap = -1;
  private judgedLimit = false;
  autoRight = false;
  recoveryAvailable?: (point: TrackPoint) => boolean;
  private checkpoint = 0;
  private recoveryRemaining = 0;
  private airborne = false;
  private flightTime = 0;
  private forecast = 0;
  readonly fallingPosition = new Vector3();
  readonly fallingVelocity = new Vector3();
  readonly airPosition = new Vector3();
  private readonly airVelocity = new Vector3();
  private readonly displacement = new Vector3();
  private readonly target = new Vector3();
  private readonly freeUp = new Vector3(0, 1, 0);
  private readonly freeHeading = new Vector3(0, 0, 1);

  constructor(course: Course | Course[], best: number | null = null, public magnet = 50,
    readonly required = Infinity, lane = 0, private readonly shift: number | readonly number[] = 0, private readonly collision?: RoadCollision, private readonly random = Math.random) {
    this.lanes = Array.isArray(course) ? course : [course];
    this.lapLane = lane;
    this.best = best;
  }
  get lane() {
    return this.course.points.length ? this.course.points[pointIndex(this.course, this.distance)].lane ?? this.lapLane : this.lapLane;
  }
  private nextRail() { return typeof this.shift === 'number' ? (this.lapLane + this.shift) % this.lanes.length : this.shift[this.lapLane]; }
  private plannedFlight?: {
    start: TrackPoint; end: TrackPoint; first: number; last: number; time: number; duration: number;
    trick: TrackPoint['airTrick']; takeoff: Quaternion; touchdown: Quaternion;
  };
  private readonly flightOrientation = new Quaternion();
  private readonly flightSpin = new Quaternion();
  private readonly flightBasis = new Matrix4();
  private readonly spinAxis = new Vector3();
  private readonly landingOffset = new Vector3();
  private readonly landingPosition = new Vector3();
  private landingRemaining = 0;
  isPlannedJump = false;
  get jumping() { return this.airborne || this.isPlannedJump; }
  activateBoost() { this.speed = 200 / 3.6; }
  get righting() { return this.recoveryRemaining / .48; }
  recover() {
    if (this.state !== 'crashed') return;
    const point = this.course.points[pointIndex(this.course, this.checkpoint)];
    if (this.recoveryAvailable && !this.recoveryAvailable(point)) return;
    this.distance = this.checkpoint;
    this.speed = this.fallTime = this.risk = this.aheadRisk = this.flightTime = 0;
    this.balance = null;
    this.landingRemaining = 0;
    this.airborne = false;
    this.reason = '';
    this.recoveryRemaining = .48;
    this.state = 'driving';
  }
  get pose() {
    if (this.isPlannedJump) return { position: this.airPosition, forward: this.freeHeading, up: this.freeUp };
    if (!this.landingRemaining) return undefined;
    const points = this.course.points;
    const index = pointIndex(this.course, this.distance);
    const a = points[index], b = points[index + 1] ?? a;
    const t = Math.max(0, Math.min(1, (this.distance - a.s) / Math.max(.001, b.s - a.s)));
    this.landingPosition.copy(a.position).lerp(b.position, t).addScaledVector(a.up, CAR_HEIGHT)
      .addScaledVector(this.landingOffset, (this.landingRemaining / .18) ** 2);
    return { position: this.landingPosition, forward: a.forward, up: a.up };
  }

  private launchJump(firstGap: number, dt: number) {
    const points = this.course.points;
    const lip = points[firstGap - 1];
    let landing = firstGap + 1;
    while (landing < points.length && points[landing].gap) landing++;
    const start = points[landing];
    if (!lip || !start || start.piece !== lip.piece) {
      this.crash('Нет площадки приземления', lip ?? points[firstGap]);
      return;
    }
    let end = landing + 1;
    while (end + 1 < points.length && points[end + 1].piece === lip.piece && points[end + 1].t <= JUMP_RUNOUT) end++;
    const endPoint = points[end];
    this.isPlannedJump = true;
    this.balance = null;
    this.freeHeading.copy(lip.position).sub(points[Math.max(0, firstGap - 3)].position).normalize();
    this.freeUp.copy(lip.up).addScaledVector(this.freeHeading, -lip.up.dot(this.freeHeading)).normalize();
    this.airPosition.copy(lip.position).addScaledVector(lip.up, CAR_HEIGHT);
    this.airVelocity.copy(this.freeHeading).multiplyScalar(this.speed);
    const height = this.displacement.copy(this.airPosition).sub(start.position).dot(endPoint.up) - CAR_HEIGHT;
    const rise = this.airVelocity.dot(endPoint.up);
    const gravity = Math.max(.01, G * endPoint.up.y);
    const duration = Math.max(.05, (rise + Math.sqrt(Math.max(0, rise ** 2 + 2 * gravity * height))) / gravity);
    const takeoff = new Quaternion().setFromRotationMatrix(this.flightBasis.makeBasis(
      this.displacement.crossVectors(this.freeUp, this.freeHeading), this.freeUp, this.freeHeading));
    const touchdown = new Quaternion().setFromRotationMatrix(this.flightBasis.makeBasis(endPoint.right, endPoint.up, endPoint.forward));
    this.plannedFlight = { start, end: endPoint, first: landing, last: end, time: 0, duration, trick: lip.airTrick, takeoff, touchdown };
    this.distance = lip.s;
    this.stepJump(dt);
  }

  private stepJump(dt: number) {
    const flight = this.plannedFlight!;
    const { start, end } = flight;
    const next = integrateFlight(this.airPosition, this.airVelocity, dt, this.target);
    flight.time += dt;
    const phase = Math.min(1, flight.time / flight.duration);
    const angle = 2 * Math.PI * phase * phase * (3 - 2 * phase) * (flight.trick?.sign ?? 0);
    this.spinAxis.set(flight.trick?.axis === 'pitch' ? 1 : 0, 0, flight.trick?.axis === 'roll' ? 1 : 0);
    this.flightOrientation.copy(flight.takeoff).slerp(flight.touchdown, phase);
    if (flight.trick) this.flightOrientation.multiply(this.flightSpin.setFromAxisAngle(this.spinAxis, angle));
    this.freeHeading.set(0, 0, 1).applyQuaternion(this.flightOrientation);
    this.freeUp.set(0, 1, 0).applyQuaternion(this.flightOrientation);
    const axis = end.forward;
    const up = end.up;
    const above = this.displacement.copy(this.airPosition).sub(start.position).dot(up) - CAR_HEIGHT;
    const below = this.displacement.copy(next).sub(start.position).dot(up) - CAR_HEIGHT;
    const hit = this.collision?.sweep(this.airPosition, next, this.freeHeading, this.freeUp);
    const intendedSurface = hit?.rail === this.lapLane && hit.index >= flight.first - 2 && hit.index <= flight.last;
    const departing = hit?.rail === this.lapLane && flight.time < .10 && hit.index < flight.first;
    if (hit && !intendedSurface && !departing) {
      this.airPosition.lerp(next, hit.time);
      this.airVelocity.y -= G * dt * hit.time;
      this.crash('Удар во время прыжка', start);
      return;
    }
    if (above >= 0 && below <= 0 && this.airVelocity.dot(up) - G * up.y * dt < 0) {
      const fraction = above / Math.max(.00001, above - below);
      const touchdown = this.displacement.copy(this.airPosition).lerp(next, fraction);
      const along = touchdown.sub(start.position).dot(axis);
      const span = end.s - start.s;
      if (along >= 0 && along <= span && Math.abs(touchdown.dot(end.right)) < .69) {
        this.distance = start.s + along;
        this.landingOffset.copy(this.airPosition).lerp(next, fraction).sub(start.position)
          .addScaledVector(axis, -along).addScaledVector(up, -CAR_HEIGHT);
        this.landingRemaining = .18;
        this.speed = Math.max(0, this.airVelocity.dot(axis));
        this.isPlannedJump = false;
        this.plannedFlight = undefined;
        return;
      }
    }
    this.airPosition.copy(next);
    this.airVelocity.y -= G * dt;
    if (flight.time > 2 || this.airPosition.y < start.position.y - 7) {
      this.crash('Приземление мимо направляющей', start);
    }
  }

  private moveFree(position: Vector3, velocity: Vector3, dt: number): Hit | undefined {
    const end = this.target.copy(position).addScaledVector(velocity, dt);
    const hit = this.collision?.sweep(position, end, this.freeHeading, this.freeUp);
    if (hit) position.lerp(end, Math.max(0, hit.time - .002)).addScaledVector(hit.normal, .003);
    else position.copy(end);
    return hit;
  }
  crash(reason: string, point: TrackPoint) {
    this.state = 'crashed';
    this.fallTime = 0;
    this.reason = reason;
    if (this.jumping) {
      this.fallingPosition.copy(this.airPosition);
      this.fallingVelocity.copy(this.airVelocity);
    } else {
      this.freeHeading.copy(point.forward);
      this.freeUp.copy(point.up);
      this.fallingPosition.copy(point.position).addScaledVector(point.up, .11);
      this.fallingVelocity.copy(point.forward).multiplyScalar(this.speed);
    }
    this.airborne = this.isPlannedJump = false;
    this.plannedFlight = undefined;
    this.landingRemaining = 0;
  }

  step(input: Controls, dt: number) {
    this.braking = this.state === 'driving' && input.brake;
    this.landingRemaining = Math.max(0, this.landingRemaining - dt);
    if (this.state === 'crashed') {
      this.lapTime += dt;
      this.elapsed += dt;
      const hit = this.moveFree(this.fallingPosition, this.fallingVelocity, dt);
      if (hit) {
        const impact = Math.min(0, this.fallingVelocity.dot(hit.normal));
        this.fallingVelocity.addScaledVector(hit.normal, -1.22 * impact).multiplyScalar(.72);
      }
      this.fallingVelocity.y -= G * dt;
      if (this.fallingPosition.y < -150) this.fallingVelocity.set(0, 0, 0);
      this.fallTime += dt;
      if (this.autoRight && this.fallTime > 1.4) this.recover();
      return;
    }
    if (this.state === 'finished' || !this.course.closed) return;
    if (this.recoveryRemaining > 0) {
      const point = this.course.points[pointIndex(this.course, this.distance)];
      const remaining = this.recoveryRemaining - dt;
      this.recoveryRemaining = remaining > 0 ? remaining : this.recoveryAvailable?.(point) === false ? dt : 0;
      this.elapsed += dt;
      this.lapTime += dt;
      return;
    }
    if (this.state === 'ready') {
      if (!input.gas) return;
      this.state = 'driving';
    }
    if (this.isPlannedJump) {
      this.elapsed += dt;
      this.lapTime += dt;
      this.stepJump(dt);
      return;
    }
    const point = this.course.points[pointIndex(this.course, this.distance)];
    if (!this.jumping && !point.gap && !point.airborne && point.up.y > .96 && Math.abs(point.forward.y) < .18 && point.curvature.lengthSq() < .003) {
      this.checkpoint = this.distance;
    }

    if (!this.airborne && point.airborne && this.speed > 8) {
      if (this.flightTime === 0) {
        this.airborne = true;
        this.freeHeading.copy(point.forward);
        this.freeUp.copy(point.up);
        this.airPosition.copy(point.position).addScaledVector(point.up, .11);
        this.airVelocity.copy(point.forward).multiplyScalar(this.speed);
      }
    } else if (!point.airborne && !this.airborne) this.flightTime = 0;

    const oldSpeed = this.speed;
    const traction = point.gap ? 0 : input.brake ? -BRAKE : input.gas && this.speed <= MAX_SPEED ? motor(this.speed) : -.6;
    const acceleration = traction + (point.boost || 0) - G * point.forward.y - DRAG * this.speed ** 2;
    this.speed = this.airborne ? Math.max(0, Math.min(MAX_SPEED, this.airVelocity.dot(point.forward)))
      : Math.max(0, Math.min(Math.max(MAX_SPEED, oldSpeed), this.speed + acceleration * dt));
    const lapDistance = this.course.length;
    this.distance += (oldSpeed + this.speed) * .5 * dt;
    this.elapsed += dt;
    this.lapTime += dt;
    if (this.distance >= lapDistance) {
      const remainder = this.distance - lapDistance;
      const fraction = remainder / Math.max(.001, (oldSpeed + this.speed) * .5 * dt);
      const completed = this.lapTime - dt * fraction;
      this.best = this.best === null ? completed : Math.min(this.best, completed);
      this.lapTime = dt * fraction;
      this.laps++;
      if (this.laps >= this.required) {
        this.distance = lapDistance;
        this.elapsed -= dt * fraction;
        this.speed = 0;
        this.state = 'finished';
        return;
      }
      this.distance = remainder;
      this.checkpoint = 0;
      this.lapLane = this.nextRail();
    }

    if (this.airborne) {
      const contact = this.moveFree(this.airPosition, this.airVelocity, dt);
      this.airVelocity.y -= G * dt;
      this.flightTime += dt;
      const index = pointIndex(this.course, this.distance);
      const landing = this.course.points[contact && Math.abs(contact.index - index) < 15 ? contact.index : index];
      const delta = this.displacement.copy(this.airPosition).sub(landing.position);
      if (contact || (!this.collision && this.flightTime > .13 && delta.dot(landing.up) < .19 && this.airVelocity.dot(landing.up) < 0)) {
        if (this.flightTime < .1 || (contact && (contact.normal.dot(landing.up) < .6 || Math.abs(contact.index - index) >= 15))
          || Math.abs(delta.dot(landing.right)) > .68 || this.airVelocity.dot(landing.up) < -8.5) {
          this.crash('Приземление мимо направляющей', landing);
          return;
        }
        this.airborne = false;
        this.distance = Math.max(landing.s, this.distance - 1);
      } else if (this.flightTime > 1.6) {
        this.crash('Приземление мимо направляющей', landing);
        return;
      }
    }

    const contactIndex = pointIndex(this.course, this.distance);
    const contactPoint = this.course.points[contactIndex];
    if (contactPoint.gap) {
      let firstGap = contactIndex;
      while (firstGap > 0 && this.course.points[firstGap - 1].gap) firstGap--;
      const lip = this.course.points[firstGap - 1];
      const remainder = lip ? (this.distance - lip.s) / Math.max(this.speed, .01) : 0;
      this.launchJump(firstGap, Math.min(dt, Math.max(0, remainder)));
      return;
    }
    const actual = margin(contactPoint, this.speed, this.magnet);
    this.balance = this.jumping ? null : actual;
    const measured = this.jumping ? 0 : actual.risk;
    this.risk += (measured - this.risk) * (1 - Math.exp(-dt * (measured > this.risk ? 14 : 5)));
    if (contactPoint.piece !== this.judgedPiece || this.laps !== this.judgedLap) {
      this.judgedPiece = contactPoint.piece;
      this.judgedLap = this.laps;
      this.judgedLimit = false;
    }
    if (!this.jumping && actual.excess > 1e-8) {
      this.risk = Math.max(1, this.risk);
      this.crash(actual.detaching ? 'Срыв с направляющей' : 'Силы сцепления не хватило в повороте', contactPoint);
      return;
    }
    if (!this.jumping && actual.atLimit && !this.judgedLimit) {
      this.judgedLimit = true;
      if (this.random() < riskChances[riskBand(actual.risk)]) {
        this.risk = Math.max(actual.risk, this.risk);
        this.crash('Вылет на пределе сцепления', contactPoint);
        return;
      }
    }
    this.forecast -= dt;
    if (this.forecast > 0) return;
    this.forecast = .06;
    const upcomingLane = this.lanes[this.nextRail()];
    const brake = Math.max(4, BRAKE + G * point.forward.y - (point.boost || 0) - 2);
    const horizon = Math.max(7, this.speed * .56 + this.speed ** 2 / (2 * brake));
    let forecast = 0;
    for (let ahead = .8; ahead <= horizon; ahead += Math.max(.75, horizon / 32)) {
      const travelled = this.distance + ahead;
      const route = travelled >= this.course.length ? upcomingLane : this.course;
      const distance = travelled >= this.course.length ? (travelled - this.course.length) % route.length : travelled;
      const next = route.points[pointIndex(route, distance)];
      const localRisk = margin(next, this.speed, this.magnet).risk;
      const limit = safeInterval(next, this.magnet, true).max;
      const needed = Math.max(0, this.speed ** 2 - limit) / (2 * brake);
      if (needed + this.speed * .56 >= ahead || localRisk < .56) forecast = Math.max(forecast, localRisk);
    }
    this.aheadRisk += (forecast - this.aheadRisk) * (1 - Math.exp(-.06 * (forecast > this.aheadRisk ? 17 : 5)));
  }
}
