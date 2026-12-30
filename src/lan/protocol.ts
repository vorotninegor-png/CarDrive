import type { DrivingState } from '../driver';
import type { margin } from '../dynamics';
import type { Layout } from '../track';

export const LAN_VERSION = 3;
export const MAX_LAN_PAYLOAD = 2_000_000;
export type RacePhase = 'lobby' | 'countdown' | 'racing' | 'finished';
export interface RaceSettings { laps: number; magnet: number; autoRight: boolean }
export interface Member {
  id: string;
  name: string;
  lane: number;
  connected: boolean;
  ready: boolean;
}
export interface Lobby {
  title: string;
  capacity: number;
  host: string;
  phase: RacePhase;
  epoch: number;
  track: { name: string; lanes: number; pieces: number; revision: number };
  settings: RaceSettings;
  members: Member[];
}
export interface DriverState {
  id: string;
  lapLane: number;
  lane: number;
  distance: number;
  speed: number;
  laps: number;
  elapsed: number;
  lapTime: number;
  best: number | null;
  state: DrivingState;
  reason: string;
  risk: number;
  aheadRisk: number;
  balance: ReturnType<typeof margin> | null;
  righting: number;
  jumping: boolean;
  position: [number, number, number];
  forward: [number, number, number];
  up: [number, number, number];
  braking: boolean;
  place: number | null;
}
export interface RaceFrame {
  epoch: number;
  tick: number;
  phase: RacePhase;
  countdown: number;
  drivers: DriverState[];
}
export type LanEvent =
  | { type: 'lobby'; data: Lobby }
  | { type: 'race'; data: RaceFrame }
  | { type: 'closed'; reason?: string };

export type Command =
  | { type: 'ready'; ready: boolean }
  | { type: 'settings'; settings: RaceSettings }
  | { type: 'track'; layout?: Layout }
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'input'; seq: number; gas: boolean; brake: boolean; recover: boolean }
  | { type: 'leave' };

export interface Session { player: string; token: string }
export interface RoomAddress { address: string; kind: 'tailscale' | 'radmin' | 'lan' | 'wss'; adapter: string }
export interface LauncherInfo { version: number; room: boolean; addresses: RoomAddress[]; serveCommand?: string }
export interface CreatedRoom { session: Session; endpoint: string; addresses: RoomAddress[]; serveCommand?: string }
export type ClientPacket =
  | { type: 'join'; version: number; name: string }
  | { type: 'resume'; version: number; token: string }
  | { type: 'command'; request: number; command: Command };
export type ServerPacket = LanEvent
  | { type: 'welcome'; session: Session }
  | { type: 'track'; data: Layout; revision: number }
  | { type: 'reply'; request: number; error?: string }
  | { type: 'error'; message: string };
