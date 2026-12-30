import type { DrivingState } from '../driver';
import type { margin } from '../dynamics';
import type { Layout } from '../track';

export const LAN_VERSION = 1;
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
  | { type: 'closed' };

export type Command =
  | { type: 'ready'; ready: boolean }
  | { type: 'settings'; settings: RaceSettings }
  | { type: 'track'; layout?: Layout }
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'input'; seq: number; gas: boolean; brake: boolean; recover: boolean }
  | { type: 'leave' };

export interface Session { player: string; token: string }
export interface ServerInfo { version: number; canCreate: boolean; room: boolean; addresses: string[] }
