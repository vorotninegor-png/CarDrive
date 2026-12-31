import { Vector3 } from 'three';
import { fitsBoard } from '../board';
import { Driver, pointIndex, type Controls } from '../driver';
import { isDriveable } from '../dynamics';
import { compileLayout, type Network } from '../network';
import { RoadCollision } from '../road-collision';
import { parseLayout } from '../storage';
import type { Layout } from '../track';
import type { Command, DriverState, LanEvent, Lobby, RaceFrame, RacePhase, RaceSettings, Session } from './protocol';

const STEP = 1 / 120;
const REJOIN_MS = 90_000;
const INPUT_MS = 550;
const STOPPED: Controls = { gas: false, brake: true };
type Send = (event: LanEvent) => void;

interface Player extends Session {
  name: string;
  ready: boolean;
  seat: number;
  connected: Set<Send>;
  lastSeen: number;
  input: Controls;
  inputTime: number;
  sequence: number;
  driver?: Driver;
  place: number | null;
}

function safeLayout(input: unknown) {
  if (!input || typeof input !== 'object') throw new Error('Выберите трассу.');
  const layout = parseLayout(JSON.stringify({ ...input, format: 'cardrive-track-1' }));
  const complexity = layout.pieces.reduce((sum, p) => sum + Math.max(p.length / .55, 100), 0);
  if (complexity > 290_000 || layout.pieces.reduce((n, p) => n + p.length, 0) > 30_000) {
    throw new Error('Трасса слишком велика для локального заезда.');
  }
  return layout;
}

function compileRace(layout: Layout, magnet: number) {
  const net = compileLayout(layout, true, true);
  if (!net.closed) throw new Error(net.issue || 'Трасса должна быть замкнутой.');
  if (net.count < 2) throw new Error('Для мультиплеера нужны две дорожки или больше.');
  if (layout.board && !fitsBoard(net, layout.board)) throw new Error('Трасса выходит за границы площадки.');
  if (!net.courses.every(lane => isDriveable(lane.points, magnet, true))) throw new Error('Нет безопасного темпа для выбранного сцепления.');
  return net;
}

function snapshot(player: Player, driver: Driver): DriverState {
  const { points } = driver.course;
  const i = pointIndex(driver.course, driver.distance);
  const a = points[i], b = points[i + 1] ?? a;
  const fraction = Math.max(0, Math.min(1, (driver.distance - a.s) / Math.max(.001, b.s - a.s)));
  const forward = a.forward.clone().lerp(b.forward, fraction).normalize();
  const up = a.up.clone().lerp(b.up, fraction).normalize();
  const position = driver.state === 'crashed' ? driver.fallingPosition
    : driver.jumping ? driver.airPosition : new Vector3().copy(a.position).lerp(b.position, fraction).addScaledVector(up, .11);
  return {
    id: player.player, lapLane: driver.lapLane, lane: driver.lane, distance: driver.distance, speed: driver.speed,
    laps: driver.laps, elapsed: driver.elapsed, lapTime: driver.lapTime, best: driver.best, state: driver.state,
    reason: driver.reason, risk: driver.risk, aheadRisk: driver.aheadRisk, balance: driver.balance, righting: driver.righting,
    jumping: driver.jumping, position: position.toArray(), forward: forward.toArray(), up: up.toArray(),
    braking: player.input.brake, place: player.place,
  };
}

export class LanRoom {
  readonly host: string;
  private members = new Map<string, Player>();
  private settings: RaceSettings = { laps: 2, magnet: 50, autoRight: true };
  private layout: Layout;
  private network: Network;
  private phase: RacePhase = 'lobby';
  private revision = 1;
  private epoch = 0;
  private tick = 0;
  private countdown = 0;
  private place = 0;
  private budget = 0;
  private sent = 0;
  private swept = 0;
  private time: number;
  closed = false;

  constructor(host: Session, name: string, private readonly starter: Layout, now: number,
    private readonly title = 'CarDrive', private readonly capacity = 4) {
    if (!title.trim() || title.length > 48) throw new Error('Укажите название комнаты до 48 символов.');
    if (!Number.isInteger(capacity) || capacity < 2 || capacity > 4) throw new Error('В комнате может быть от 2 до 4 игроков.');
    this.host = host.player;
    this.layout = starter;
    this.network = compileRace(starter, this.settings.magnet);
    this.time = now;
    this.join(host, name, now);
  }

  join(session: Session, name: string, now: number) {
    if (this.closed || this.phase !== 'lobby') throw new Error('Заезд уже начался. Дождитесь возвращения в комнату.');
    if (this.members.size >= this.capacity) throw new Error('Комната заполнена. Свободных дорожек нет.');
    const trimmed = name.trim().slice(0, 24);
    if (!trimmed) throw new Error('Введите имя игрока.');
    const seats = new Set([...this.members.values()].map(member => member.seat));
    let seat = 0;
    while (seats.has(seat)) seat++;
    const names = new Set([...this.members.values()].map(member => member.name));
    let display = trimmed, suffix = 2;
    while (names.has(display)) display = trimmed.slice(0, 20) + ' (' + suffix++ + ')';
    this.members.set(session.token, {
      ...session, name: display, seat, ready: false, connected: new Set(), lastSeen: now,
      input: STOPPED, inputTime: 0, sequence: -1, place: null,
    });
    this.broadcastLobby();
  }

  private require(token: string) {
    const member = this.members.get(token);
    if (!member || this.closed) throw new Error('Комната закрыта или время переподключения истекло.');
    return member;
  }

  session(token: string): Session {
    const { player } = this.require(token);
    return { token, player };
  }
  track(token: string) { this.require(token); return this.layout; }

  attach(token: string, send: Send, now: number) {
    const p = this.require(token);
    p.lastSeen = now;
    if (!p.connected.size) {
      p.input = STOPPED;
      p.sequence = -1;
    }
    p.connected.add(send);
    this.broadcastLobby();
    if (this.phase !== 'lobby') send({ type: 'race', data: this.frame() });
    return () => {
      if (!p.connected.delete(send) || p.connected.size) return;
      p.lastSeen = this.time;
      p.input = STOPPED;
      if (this.phase === 'lobby') p.ready = false;
      this.broadcastLobby();
    };
  }

  private lobby(): Lobby {
    return {
      title: this.title, capacity: this.capacity, host: this.host, phase: this.phase, epoch: this.epoch, settings: this.settings,
      track: { name: this.layout.name, lanes: this.network.count, pieces: this.layout.pieces.length, revision: this.revision },
      members: [...this.members.values()].map(p => ({
        id: p.player, name: p.name, lane: p.seat, connected: p.connected.size > 0, ready: p.ready,
      })),
    };
  }

  private frame(): RaceFrame {
    const drivers = [...this.members.values()].flatMap(p => p.driver ? [snapshot(p, p.driver)] : []);
    return { epoch: this.epoch, tick: this.tick, phase: this.phase, countdown: this.countdown, drivers };
  }

  private broadcast(event: LanEvent) {
    for (const p of this.members.values()) for (const send of p.connected) send(event);
  }

  private broadcastLobby() { this.broadcast({ type: 'lobby', data: this.lobby() }); }

  private remove(p: Player) {
    if (p.player === this.host) {
      this.closed = true;
      this.broadcast({ type: 'closed' });
      this.members.clear();
      return;
    }
    for (const send of p.connected) send({ type: 'closed' });
    this.members.delete(p.token);
    if (this.phase === 'countdown') this.endRace();
    else this.broadcastLobby();
  }

  private resetReadiness() {
    for (const p of this.members.values()) p.ready = false;
    this.broadcastLobby();
  }

  private endRace() {
    this.phase = 'lobby';
    for (const p of this.members.values()) { p.driver = undefined; p.place = null; p.input = STOPPED; }
    this.resetReadiness();
  }

  command(token: string, command: Command, now: number) {
    const p = this.require(token);
    if (!command || typeof command !== 'object') throw new Error('Неверная команда.');
    if (command.type === 'leave') return this.remove(p);
    if (command.type === 'input') {
      if (this.phase !== 'racing' || !p.connected.size || !p.driver || !Number.isSafeInteger(command.seq) || command.seq <= p.sequence) return;
      p.sequence = command.seq;
      p.input = { gas: command.gas === true, brake: command.brake === true };
      p.inputTime = now;
      if (command.recover === true) p.driver.recover();
      return;
    }
    if (command.type === 'ready') {
      if (this.phase !== 'lobby' || !p.connected.size) throw new Error('Готовность можно сменить в комнате.');
      p.ready = command.ready === true;
      this.broadcastLobby();
      return;
    }
    if (p.player !== this.host) throw new Error('Этой настройкой управляет хост.');
    if (command.type === 'stop') return this.endRace();
    if (this.phase !== 'lobby') throw new Error('Сначала вернитесь в комнату.');

    switch (command.type) {
      case 'settings': {
        const { laps, magnet, autoRight } = command.settings ?? {};
        if (!Number.isInteger(laps) || laps < 1 || laps > 99
          || !Number.isFinite(magnet) || magnet < 0 || magnet > 100 || typeof autoRight !== 'boolean') {
          throw new Error('Проверьте настройки гонки.');
        }
        if (!this.network.courses.every(lane => isDriveable(lane.points, magnet, true))) {
          throw new Error('При этой силе магнита нет безопасного темпа.');
        }
        this.settings = { laps, magnet, autoRight };
        this.resetReadiness();
        break;
      }
      case 'track': {
        const layout = command.layout === undefined ? this.starter : safeLayout(command.layout);
        const net = compileRace(layout, this.settings.magnet);
        if (net.count < this.capacity) throw new Error('На трассе меньше дорожек, чем мест в комнате.');
        this.layout = layout;
        this.network = net;
        this.revision++;
        const seats = [...this.members.values()].sort((a, b) => a.seat - b.seat);
        seats.forEach((member, seat) => { member.seat = seat; });
        this.resetReadiness();
        break;
      }
      case 'start': {
        const players = [...this.members.values()];
        if (players.length < 2 || players.some(member => !member.connected.size || !member.ready)) {
          throw new Error('Нужно минимум два подключённых игрока. Все должны нажать «Готов».');
        }
        const { courses, count, shift } = this.network;
        const collision = new RoadCollision(courses);
        for (const member of players) {
          member.driver = new Driver(courses, null, this.settings.magnet, this.settings.laps, member.seat % count, shift, collision);
          member.driver.autoRight = this.settings.autoRight;
          member.place = null;
          member.input = STOPPED;
          member.sequence = -1;
        }
        this.epoch++;
        this.tick = 0;
        this.countdown = 3;
        this.place = 0;
        this.budget = 0;
        this.phase = 'countdown';
        this.broadcastLobby();
        this.broadcast({ type: 'race', data: this.frame() });
        break;
      }
      default: throw new Error('Команда не поддерживается.');
    }
  }

  advance(now: number) {
    if (this.closed) return;
    const dt = Math.max(0, Math.min(.25, (now - this.time) / 1000));
    this.time = now;
    if (now - this.swept >= 1000) {
      this.swept = now;
      for (const p of this.members.values()) if (!p.connected.size && now - p.lastSeen > REJOIN_MS) this.remove(p);
      if (this.closed) return;
    }
    if (this.phase === 'lobby' || this.phase === 'finished') return;
    if (this.phase === 'countdown') {
      this.countdown = Math.max(0, this.countdown - dt);
      if (this.countdown === 0) {
        this.phase = 'racing';
        for (const p of this.members.values()) if (p.driver) p.driver.state = 'driving';
        this.broadcastLobby();
      }
    } else {
      this.budget += dt;
      while (this.budget >= STEP) {
        this.budget -= STEP;
        this.tick++;
        const finished: Player[] = [];
        for (const p of this.members.values()) {
          if (!p.driver || p.driver.state === 'finished') continue;
          if (!p.connected.size || now - p.inputTime > INPUT_MS) p.input = STOPPED;
          p.driver.step(p.input, STEP);
          if ((p.driver.state as Driver['state']) === 'finished') finished.push(p);
        }
        finished.sort((a, b) => a.driver!.elapsed - b.driver!.elapsed);
        for (const p of finished) p.place = ++this.place;
      }
      if ([...this.members.values()].every(p => p.driver?.state === 'finished')) {
        this.phase = 'finished';
        this.broadcastLobby();
      }
    }
    if (now - this.sent >= 48 || this.phase === 'finished') {
      this.sent = now;
      this.broadcast({ type: 'race', data: this.frame() });
    }
  }
}
