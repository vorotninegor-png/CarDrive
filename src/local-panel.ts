import { cameraNames, raceCameras, type RaceCameraMode } from './race-camera';
import { firstUnsafeBoost } from './boost-safety';
import { planTracks, trackSeed } from './generator';
import { controlCodes, localRace, seats, type LocalOptions } from './local-race';
import { compileLayout, type Network } from './network';
import { botDifficulty } from './opponent';
import { raceMap } from './race-map';
import { rgbClient } from './rgb-client';
import { defaults, parseWorld, themes, worldPresets } from './world-layout';
import type { Layout } from './track';
import type { view } from './view';


const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const field = (id: string) => byId<HTMLInputElement | HTMLSelectElement>('local-' + id);
const value = (id: string) => field(id).value;
const flag = (id: string) => byId<HTMLInputElement>('local-' + id);
const control = (id: string) => byId<HTMLButtonElement>('local-' + id);
const uiColor = (color: number) => '#' + color.toString(16).padStart(6, '0');
const time = (seconds: number) => Math.floor(seconds / 60) + ':' + (seconds % 60).toFixed(3).padStart(6, '0');

export function localPanel(graphics: ReturnType<typeof view>, hooks: {
  tracks(): Layout[];
  start(layout: Layout): void;
  setup(): void;
  home(): void;
  active(): 'setup' | 'race' | undefined;
}) {
  const form = byId<HTMLFormElement>('local-form');
  const viewports = byId('local-viewports');
  const testPanel = byId<HTMLDetailsElement>('local-check');
  const signal = byId('local-signal');
  const note = byId('local-setup-info');
  const results = byId('local-race-results');
  const keyNote = byId('local-key-note');
  const rgb = rgbClient(byId('local-rgb-status'), makeKeys(byId('local-rgb-preview')));
  const keyPreview = makeKeys(byId('local-key-preview'));
  const keys = new Set<string>();
  const cameras = seats.map((seat, i) => {
    const label = document.createElement('label');
    const camera = document.createElement('select');
    label.append('Камера игрока ' + (i + 1) + ' · ' + seat.caption, camera);
    label.style.setProperty('--seat', uiColor(seat.color));
    camera.append(...raceCameras.map(mode => new Option(cameraNames[mode], mode)));
    byId('local-cameras').append(label);
    return { label, camera };
  });
  let choices: Layout[] = [];
  let session: { layout: Layout; network: Network; settings: LocalOptions; modes: RaceCameraMode[]; race: ReturnType<typeof localRace> } | undefined;
  let huds: ReturnType<typeof makeHud>[] = [];
  let hudClock = 0;
  let buildRevision = 0;
  let check: { codes: string[]; timer: number; high: number } | undefined;

  function makeKeys(parent: HTMLElement) {
    const glyphs = ['W', 'S', '↑', '↓', 'I', 'K', 'T', 'G'];
    for (const [i, code] of [...controlCodes].entries()) {
      const key = document.createElement('kbd');
      key.dataset.code = code;
      key.textContent = glyphs[i];
      key.style.setProperty('--key-light', uiColor(seats[i >> 1].color));
      parent.append(key);
    }
    return parent;
  }
  function makeHud(i: number, race: ReturnType<typeof localRace>, settings: LocalOptions, network: Network) {
    const pane = document.createElement('div');
    pane.className = 'local-pane';
    pane.dataset.seat = seats[i].area;
    pane.dataset.player = String(i + 1);
    pane.style.setProperty('--seat', uiColor(seats[i].color));
    pane.innerHTML = '<div class="local-hud"><b class="local-speed">0</b><small>км/ч</small><div class="local-readout"></div><progress class="local-danger" max="100" value="0" aria-label="Опасность"></progress></div><div class="local-map"><canvas></canvas><canvas></canvas></div><div class="local-message" hidden></div>';
    const mapBox = pane.querySelector<HTMLElement>('.local-map')!;
    const [back, dots] = mapBox.querySelectorAll('canvas');
    const map = raceMap(mapBox, back, dots);
    const speed = pane.querySelector<HTMLElement>('.local-speed')!;
    const readout = pane.querySelector<HTMLElement>('.local-readout')!;
    const danger = pane.querySelector<HTMLProgressElement>('.local-danger')!;
    const message = pane.querySelector<HTMLElement>('.local-message')!;
    const otherCars = race.cars.filter((_, n) => n !== i);
    const colors = [race.colors[i], ...race.colors.filter((_, n) => n !== i)];
    map.trace(network);
    viewports.append(pane);
    let restore: HTMLButtonElement | undefined;
    return {
      map,
      update() {
        const car = race.cars[i];
        const finished = race.finishes.get(i);
        const risk = Math.round(100 * Math.min(1, Math.max(car.risk, car.aheadRisk)));
        speed.textContent = String(Math.round(car.speed * 3.6));
        danger.value = risk;
        danger.style.accentColor = risk > 80 ? '#ff5e65' : risk > 60 ? '#ff964e' : risk > 30 ? '#ffe274' : 'var(--seat)';
        readout.textContent = 'Место ' + race.place(i) + '/' + race.cars.length + ' · Круги ' + car.laps + '/' + settings.laps
          + ' · ' + String.fromCharCode(65 + car.lane) + ' · Риск ' + risk + '%';
        const text = finished ? finished.place + ' место · ' + time(finished.time)
          : car.state === 'crashed' ? 'Авария · ' + car.reason : car.jumping ? 'В воздухе' : '';
        message.hidden = !text;
        if (text !== message.dataset.label) {
          message.dataset.label = text;
          message.textContent = text;
          restore = undefined;
        }
        if (car.state === 'crashed' && !restore) {
          restore = document.createElement('button');
          restore.type = 'button';
          restore.textContent = 'Восстановить';
          restore.onclick = () => race.recover(i);
          message.append(restore);
        }
        map.update(car, otherCars, colors);
      },
    };
  }
  function syncSettings() {
    const count = +value('players');
    const pick = choices[+value('track')];
    const isGenerated = !pick;
    field('lanes').disabled = !isGenerated;
    if (pick) field('lanes').value = String(pick.lanes ?? 1);
    else if (+value('lanes') < count) field('lanes').value = String(count);
    byId('local-generated').hidden = !isGenerated;
    field('count').disabled = field('level').disabled = !isGenerated;
    const botField = field('bots') as HTMLSelectElement;
    const bots = Math.min(+botField.value || 0, Math.max(0, +value('lanes') - count));
    botField.replaceChildren(...Array.from({ length: Math.max(0, +value('lanes') - count) + 1 }, (_, i) => new Option(String(i))));
    botField.value = String(bots);
    for (const [i, camera] of cameras.entries()) {
      camera.label.hidden = i >= count;
      for (const key of [seats[i].gas, seats[i].brake]) keyPreview.querySelector<HTMLElement>('[data-code=' + key + ']')!.hidden = i >= count;
    }
    control('key-test').disabled = false;
    note.textContent = +value('lanes') < count ? 'У этой трассы меньше дорожек, чем игроков.' : '';
    rgb.feed(count, 'setup');
  }
  function clear() {
    keys.clear();
    keyPreview.querySelectorAll('kbd').forEach(key => key.classList.remove('down'));
  }
  function stopCheck(message?: string) {
    if (check) clearTimeout(check.timer);
    check = undefined;
    if (message) keyNote.textContent = message;
  }
  function readCheck() {
    for (const el of keyPreview.querySelectorAll('kbd')) el.classList.toggle('down', keys.has(el.dataset.code!));
    if (!check) return;
    const present = check.codes.filter(code => keys.has(code)).length;
    check.high = Math.max(check.high, present);
    if (present === check.codes.length) stopCheck('Все выбранные клавиши зарегистрированы одновременно.');
  }
  control('key-test').onclick = () => {
    stopCheck();
    const codes = seats.slice(0, +value('players')).map((seat, i) =>
      value('combo') === 'brake' || value('combo') === 'mixed' && i % 2 ? seat.brake : seat.gas);
    const labels = codes.map(code => keyPreview.querySelector('[data-code=' + code + ']')!.textContent);
    keyNote.textContent = 'Удерживайте одновременно ' + labels.join(' + ') + '. На проверку 8 секунд.';
    check = { codes, high: 0, timer: window.setTimeout(() => {
      const detected = check?.high ?? 0;
      stopCheck(detected ? 'Получено одновременно ' + detected + ' из ' + codes.length
        + '. Если вы удерживали все клавиши, клавиатура ограничивает эту комбинацию.' : 'Нажатия не зарегистрированы. Повторите проверку.');
    }, 8000) };
  };
  function rgbOptions() {
    rgb.set({ brightness: +value('rgb-bright') / 100, smooth: flag('rgb-smooth').checked, flash: flag('rgb-flash').checked });
  }
  flag('rgb-enable').onchange = () => { if (flag('rgb-enable').checked) void rgb.check(true); else rgb.restore(); };
  for (const id of ['rgb-bright', 'rgb-smooth', 'rgb-flash']) field(id).oninput = rgbOptions;
  control('rgb-check').onclick = () => { void rgb.check(flag('rgb-enable').checked); };
  control('rgb-stop').onclick = () => { flag('rgb-enable').checked = false; rgb.restore(); };
  control('rgb-test').onclick = () => rgb.test();
  rgbOptions();

  function finishRows() {
    const current = session!;
    const list = byId('local-finish-order');
    const order = [...current.race.finishes.entries()].sort((a, b) => a[1].place - b[1].place);
    list.replaceChildren(...order.map(([i, record]) => {
      const row = document.createElement('li');
      row.textContent = (i < current.settings.players ? 'Игрок ' + (i + 1) : 'Бот ' + (i - current.settings.players + 1)) + ' · ' + time(record.time);
      row.style.color = uiColor(current.race.colors[i]);
      return row;
    }));
    results.hidden = false;
  }
  function start(layout: Layout, network: Network, settings: LocalOptions, modes: RaceCameraMode[]) {
    const race = localRace(layout, network, settings);
    huds.forEach(hud => hud.map.destroy());
    viewports.replaceChildren();
    session = { layout, network, settings, modes, race };
    viewports.dataset.count = String(settings.players);
    results.hidden = true;
    hudClock = 1;
    clear();
    stopCheck();
    hooks.start(layout);
    graphics.replace(network, layout);
    graphics.setMode('chase', false);
    graphics.resetSplit();
    graphics.showBoosts(race.boosts);
    huds = seats.slice(0, settings.players).map((_, i) => makeHud(i, race, settings, network));
  }
  function frame(dt: number) {
    if (!session) return;
    const { race, modes, settings } = session;
    race.step(dt, keys);
    const phase = race.phase;
    signal.dataset.phase = phase;
    signal.textContent = phase === 'red' ? 'Красный' : phase === 'amber' ? 'Жёлтый' : phase === 'green' ? 'Старт!' : '';
    graphics.startSignal(phase === 'racing' ? 'green' : phase);
    graphics.showBoosts(race.boosts);
    graphics.frame(race.cars[0], dt, race.cars[0].braking, race.cars.slice(1), { modes, colors: race.colors }, race.interpolation);
    hudClock += dt;
    if (hudClock < .05) return;
    hudClock = 0;
    huds.forEach(hud => hud.update());
    rgb.feed(settings.players, phase, race.cars.slice(0, settings.players).map((car, i) => ({
      speed: car.speed, risk: Math.max(car.risk, car.aheadRisk), ...race.input(i, keys),
      boost: car.speed > 150 / 3.6 + .01, flying: car.jumping, crashed: car.state === 'crashed',
      recovering: car.righting > 0, place: race.finishes.get(i)?.place,
    })));
    if (race.done && results.hidden) finishRows();
  }

  field('world-quality').replaceChildren(...Object.entries(worldPresets).map(([key, name]) => new Option(name, key)));
  field('world-quality').value = 'low';
  field('theme').replaceChildren(...Object.entries(themes).map(([key, name]) => new Option(name, key)));
  for (const id of ['players', 'lanes', 'track']) field(id).onchange = () => {
    stopCheck();
    if (id === 'track') {
      const world = choices[+value('track')]?.world;
      if (world) for (const [key, val] of Object.entries({ theme: world.theme, density: world.density, time: world.time,
        weather: world.weather, 'world-quality': world.quality })) field(key).value = String(val);
    }
    syncSettings();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const settings = { players: +value('players'), bots: +value('bots'), laps: +value('laps'),
      magnet: +value('magnet'), difficulty: botDifficulty(value('ai')) };
    const lanes = +value('lanes');
    const modes = cameras.slice(0, settings.players).map(({ camera }) => camera.value as RaceCameraMode);
    const selected = choices[+value('track')];
    const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
    submit.disabled = true;
    const revision = ++buildRevision;
    try {
      if (settings.players + settings.bots > lanes) throw new Error('Участников больше, чем дорожек.');
      const seed = String(Date.now());
      const world = parseWorld({ ...defaults, theme: value('theme'), density: +value('density'),
        seed, time: value('time'), weather: value('weather'), quality: value('world-quality') }) ?? defaults;
      let layout: Layout, network: Network;
      if (selected) {
        layout = { ...selected, world };
        network = compileLayout(layout);
      } else {
        const search = planTracks(+value('count'), +value('level'), lanes, settings.magnet, trackSeed(seed), [], false, world);
        let attempt = search.next();
        while (!attempt.done) {
          note.textContent = 'Построение трассы · попытка ' + attempt.value;
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          if (revision !== buildRevision) return;
          attempt = search.next();
        }
        ({ layout, network } = attempt.value);
        layout = { ...layout, world };
      }
      if (!network.closed) throw new Error(network.issue);
      if (firstUnsafeBoost(layout, network, settings.magnet) >= 0) throw new Error('Усилитель скорости небезопасен при выбранном магните.');
      start(layout, network, settings, modes);
    } catch (error) {
      note.textContent = error instanceof Error ? error.message : 'Не удалось подготовить гонку.';
    } finally { submit.disabled = false; }
  };
  control('repeat').onclick = () => {
    if (session) start(session.layout, session.network, session.settings, session.modes);
  };
  control('change').onclick = hooks.setup;
  control('home').onclick = hooks.home;
  window.addEventListener('keydown', event => {
    const active = hooks.active();
    if (!active) return;
    if (active === 'race' && event.code === 'KeyR' && !event.repeat) session?.race.recover();
    if (!controlCodes.has(event.code) || active === 'setup' && (!testPanel.open
      || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) return;
    event.preventDefault();
    event.stopPropagation();
    keys.add(event.code);
    if (active === 'setup') readCheck();
  }, true);
  window.addEventListener('keyup', event => { if (keys.delete(event.code) && hooks.active() === 'setup') readCheck(); }, true);
  window.addEventListener('blur', clear);
  window.addEventListener('pagehide', clear);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });
  testPanel.addEventListener('toggle', () => { if (!testPanel.open) { clear(); stopCheck(); } });

  return {
    frame, clear,
    enter() {
      const track = field('track');
      const selected = track.value || 'new';
      choices = hooks.tracks().filter(layout => (layout.lanes ?? 1) >= 2);
      track.replaceChildren(new Option('Сгенерировать новую трассу', 'new'),
        ...choices.map((layout, i) => new Option(layout.name + ' · ' + layout.lanes + ' дор.', String(i))));
      track.value = [...track.querySelectorAll('option')].some(option => option.value === selected) ? selected : 'new';
      syncSettings();
      if (flag('rgb-enable').checked) void rgb.check(true);
    },
    leaveRace() {
      clear();
      huds.forEach(hud => hud.map.destroy());
      huds = [];
      session = undefined;
      viewports.replaceChildren();
      graphics.resetSplit();
    },
    leave() {
      buildRevision++;
      clear();
      stopCheck();
      rgb.stop();
    },
  };
}
