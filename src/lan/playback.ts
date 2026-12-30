import { Vector3 } from 'three';
import type { Driver } from '../driver';
import type { Course } from '../track';
import type { DriverState, RaceFrame, RaceSettings } from './protocol';

interface Pose { position: Vector3; forward: Vector3; up: Vector3 }
export type VisualDriver = Pick<Driver, 'course' | 'distance' | 'state' | 'elapsed' | 'righting'
  | 'jumping' | 'fallingPosition' | 'airPosition'> & { pose?: Pose; braking?: boolean };
export type RaceReadout = VisualDriver & Pick<Driver, 'speed' | 'laps' | 'required' | 'lane' | 'magnet'
  | 'lapTime' | 'best' | 'risk' | 'aheadRisk' | 'balance' | 'reason'>;
export type OnlineCar = RaceReadout & { id: string; place: number | null };
type Timed = { frame: RaceFrame; arrived: number };

export class LanPlayback {
  private frames: Timed[] = [];
  private cars = new Map<string, OnlineCar>();

  push(frame: RaceFrame, arrived: number) {
    this.frames.push({ frame, arrived });
    if (this.frames.length > 10) this.frames.shift();
  }

  sample(now: number, courses: Course[], settings: RaceSettings) {
    const latest = this.frames.at(-1)?.frame;
    if (!latest) return [];
    const playhead = now - 85;
    while (this.frames.length > 2 && this.frames[1].arrived < playhead) this.frames.shift();
    const a = this.frames[0], b = this.frames[1] ?? a;
    const t = Math.max(0, Math.min(1, (playhead - a.arrived) / Math.max(1, b.arrived - a.arrived)));
    return latest.drivers.map(state => {
      const after = b.frame.drivers.find(p => p.id === state.id) ?? state;
      const before = a.frame.drivers.find(p => p.id === state.id) ?? after;
      const old = before.position;
      const next = after.position;
      const snap = Math.hypot(next[0] - old[0], next[1] - old[1], next[2] - old[2]) > 12;
      return this.update(state, after, before, snap ? 1 : t, courses[state.lapLane], settings);
    });
  }

  private update(state: DriverState, after: DriverState, before: DriverState, t: number, course: Course, settings: RaceSettings) {
    let car = this.cars.get(state.id);
    if (!car) {
      const pose = { position: new Vector3(), forward: new Vector3(), up: new Vector3() };
      car = { ...state, pose, course, required: settings.laps, magnet: settings.magnet,
        fallingPosition: pose.position, airPosition: pose.position };
      this.cars.set(state.id, car);
    } else {
      const { position: _position, forward: _forward, up: _up, ...readout } = state;
      Object.assign(car, readout, { course, required: settings.laps, magnet: settings.magnet });
    }
    const pose = car.pose!;
    function mix(vector: Vector3, a: [number, number, number], b: [number, number, number]) {
      vector.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
    }
    mix(pose.position, before.position, after.position);
    mix(pose.forward, before.forward, after.forward);
    mix(pose.up, before.up, after.up);
    pose.forward.normalize();
    pose.up.normalize();
    return car;
  }
}
