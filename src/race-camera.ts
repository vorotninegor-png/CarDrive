import { MathUtils, Matrix4, Quaternion, Vector3, type Object3D, type PerspectiveCamera } from 'three';
import { JUMP_LANDING, JUMP_LIP } from './jump';
import type { VisualDriver } from './lan/playback';
import type { Kind, TrackPoint } from './track';

export const raceCameras = ['chase', 'first', 'front', 'cinematic'] as const;
export type RaceCameraMode = typeof raceCameras[number];
export type CameraMode = RaceCameraMode | 'free';
export const cameraNames: Record<CameraMode, string> = {
  chase: 'Камера сзади', front: 'Камера спереди', first: 'Первое лицо',
  cinematic: 'Кинематографическая камера', free: 'Свободная камера',
};

const stunts = new Set<Kind>(['loop', 'asyncLoop', 'doubleLoop', 'doubleLoopExit', 'wovenLoop',
  'spiral', 'taperLoop', 'mergeTaper', 'mergeTaperTurn', 'barrel', 'swapJump', 'verticalHairpin']);
const TAU = 2 * Math.PI;
const RESPONSE = 3.7;

// The exact critically damped solution keeps position and velocity continuous
// if a second camera is requested before the previous blend finishes.
class CameraAxis {
  value = 0;
  private velocity = 0;

  follow(goal: number, dt: number, snap: boolean) {
    if (snap) {
      this.value = goal;
      this.velocity = 0;
    } else {
      const error = this.value - goal;
      const slope = this.velocity + RESPONSE * error;
      const decay = Math.exp(-RESPONSE * dt);
      this.value = goal + (error + slope * dt) * decay;
      this.velocity = (this.velocity - RESPONSE * slope * dt) * decay;
    }
    return this.value;
  }
}

export class RaceCamera {
  private readonly frame = new Quaternion();
  private readonly roadFrame = new Quaternion();
  private readonly basis = new Matrix4();
  private readonly ahead = new Vector3();
  private readonly up = new Vector3();
  private readonly right = new Vector3();
  private readonly focus = new Vector3();
  private readonly separation = new Vector3();
  private readonly direction = new CameraAxis();
  private readonly yawOffset = new CameraAxis();
  private readonly height = new CameraAxis();
  private readonly radius = new CameraAxis();
  private readonly lead = new CameraAxis();
  private readonly aimHeight = new CameraAxis();
  private readonly eye = new CameraAxis();
  private readonly stableFrame = new CameraAxis();
  private side = 1;
  private timeUntilSideChange = 0;
  private initialized = false;

  reset() { this.initialized = false; }

  update(camera: PerspectiveCamera, mode: RaceCameraMode, dt: number, car: Object3D, driver: VisualDriver,
    road: TrackPoint, kind: Kind, nearby: readonly Object3D[]) {
    const first = mode === 'first';
    const snap = !this.initialized;
    this.initialized = true;
    const jumpFrame = road.stunt ? MathUtils.smoothstep(road.t, JUMP_LIP - .12, JUMP_LIP - .025)
      * (1 - MathUtils.smoothstep(road.t, JUMP_LANDING + .015, JUMP_LANDING + .12)) : 0;
    const recovering = driver.state === 'crashed' || driver.righting > 0;
    const anchorBlend = Math.max(jumpFrame, this.stableFrame.follow(recovering ? 1 : 0, dt, snap));
    this.frame.copy(car.quaternion);
    if (anchorBlend > 0) {
      this.roadFrame.setFromRotationMatrix(this.basis.makeBasis(road.right, road.up, road.forward));
      this.frame.slerp(this.roadFrame, anchorBlend);
    }
    this.ahead.set(0, 0, 1).applyQuaternion(this.frame);
    this.up.set(0, 1, 0).applyQuaternion(this.frame);
    this.right.set(1, 0, 0).applyQuaternion(this.frame);
    let angle = 0, distance = 6.1, elevation = 2.45, focusAhead = 3.8, focusHeight = .32;
    if (first) {
      distance = .12;
      elevation = .79 + .65 * jumpFrame;
      focusAhead = 8;
      focusHeight = elevation - .01;
    } else if (mode === 'front') {
      angle = Math.PI;
      elevation = 2;
      focusAhead = -.65;
    } else if (mode === 'cinematic') {
      const curve = road.curvature.dot(road.right);
      const aerial = driver.jumping;
      const stunt = stunts.has(kind) && (!road.stunt || aerial || road.forward.y > .22);
      const event = driver.state === 'crashed' || driver.state === 'finished';
      let passing = false;
      let side = this.side;
      if (!aerial && !event && !stunt) for (const other of nearby) {
        if (other === car) continue;
        this.separation.copy(other.position).sub(car.position);
        if (this.separation.lengthSq() > 25) continue;
        const lateral = this.separation.dot(this.right);
        if (Math.abs(lateral) < 1.15) continue;
        side = -Math.sign(lateral);
        passing = true;
        break;
      }
      if (!passing && Math.abs(curve) > .003 && !aerial) side = -Math.sign(curve);
      this.timeUntilSideChange -= dt;
      if (side !== this.side && (snap || this.timeUntilSideChange <= 0)) {
        this.side = side;
        this.timeUntilSideChange = .8;
      }
      const corner = Math.min(1, Math.abs(curve) * 32);
      angle = this.side * (aerial || event ? 1.06 : stunt || passing ? .79 : .23 + .66 * corner);
      distance = aerial ? 8.6 : stunt || event ? 7.7 : 6.7;
      elevation = aerial ? 2.85 : stunt || event ? 2.65 : 2.2;
      focusAhead = aerial || event ? .7 : stunt ? 1.5 : 2.75;
    }

    // Keep an orbital path around the moving car. Keeping the radius positive
    // also lets the view glide above the roof into the cockpit.
    const delta = angle - this.direction.value;
    const nearest = angle - TAU * Math.round(delta / TAU);
    const bearing = this.direction.follow(nearest, dt, snap);
    const radius = this.radius.follow(distance, dt, snap);
    const height = this.height.follow(elevation, dt, snap);
    const lead = this.lead.follow(focusAhead, dt, snap);
    const focusY = this.aimHeight.follow(focusHeight, dt, snap);
    const nose = this.eye.follow(first ? .44 : 0, dt, snap);
    const along = nose - Math.cos(bearing) * radius;
    const across = Math.sin(bearing) * radius;
    camera.position.copy(car.position).addScaledVector(this.ahead, along)
      .addScaledVector(this.right, across).addScaledVector(this.up, height);

    // Aim relative to the orbit, so looking forward from the cockpit never
    // requires moving the focus through the camera and flipping its rotation.
    const horizontal = Math.max(4, Math.hypot(lead - along, across));
    const focusBias = .82 * Math.tanh(focusAhead / Math.max(1, distance) / .82);
    const targetYawOffset = Math.atan2(-Math.sin(angle), Math.cos(angle) + focusBias) + angle;
    const aim = -bearing + this.yawOffset.follow(targetYawOffset, dt, snap);
    this.focus.copy(camera.position).addScaledVector(this.ahead, Math.cos(aim) * horizontal)
      .addScaledVector(this.right, Math.sin(aim) * horizontal).addScaledVector(this.up, focusY - height);
    camera.up.copy(this.up);
    camera.lookAt(this.focus);
  }
}
