
import { isTurnModule } from './track-shapes';
import { autoClose, kinds, palette, editorPalette, MAX_PIECES, type Layout, type Piece } from './track';
import { buildTrack, planTracks } from './generator';
import { centerBoard, fitsBoard } from './board';
import { stockPiece, closeStockStraights } from './stock';
import { compileLayout, type Network } from './network';
import { RoadCollision } from './road-collision';
import { botController, botDifficulty, drivingPlans, playerTelemetry, raceProgress, startLanes } from './opponent';
import { crossingContacts } from './crossing';
import { raceMap } from './race-map';
import { adhesion, margin, isDriveable, riskBand, riskChances } from './dynamics';
import { Driver, pointIndex } from './driver';
import { bestLap, exportLayout, forget, history, parseLayout, saved, store } from './storage';
import { elementColors, view } from './view';
import { lanPanel } from './lan/panel';
import type { LanPlayback, OnlineCar, RaceReadout } from './lan/playback';
import './style.css';

const find = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => find<HTMLButtonElement>(id);
const input = (id: string) => find<HTMLInputElement>(id);
const sectionNames = ['menu', 'generate', 'editor', 'library', 'settings', 'multiplayer', 'race'] as const;
type Screen = typeof sectionNames[number];
type Mode = 'chase' | 'first' | 'free';
const cameraNames: Record<Mode, string> = {
  chase: 'Камера сзади', first: 'Первое лицо', free: 'Свободная камера',
};
const timeText = (ms: number) => {
  const n = Math.floor(ms * 1000);
  const minutes = Math.floor(n / 60000);
  return minutes + ':' + String(Math.floor(n / 1000) % 60).padStart(2, '0') + '.' + String(n % 1000).padStart(3, '0');
};

function start() {
  const graphics = view(find('scene'));
  const fullscreen = button('fullscreen');
  const keys = new Set<string>();
  const pedals = { gas: false, brake: false };
  const pedalPointers = { gas: new Set<number>(), brake: new Set<number>() };
  const pedalKeys = new Set<keyof typeof pedals>();
  function syncPedal(key: keyof typeof pedals) {
    pedals[key] = pedalPointers[key].size > 0 || pedalKeys.has(key);
    button(key).classList.toggle('pressed', pedals[key]);
  }
  const difficulty = input('difficulty');
  const trackName = input('track-name');
  const list = find<HTMLSelectElement>('pieces');
  const editorLength = input('piece-length');
  const editorAngle = input('piece-angle');
  const lanes = find<HTMLSelectElement>('editor-lanes');
  const radius = input('piece-radius'), rise = input('piece-rise'), bank = input('piece-bank');
  const magnet = input('magnet');
  const autoRight = input('auto-right');
  const rivalCount = find<HTMLSelectElement>('rival-count');
  const botLevel = find<HTMLSelectElement>('bot-difficulty');
  const mapContents = find('race-map');
  const map = raceMap(mapContents, find('race-map-route'), find('race-map-cars'));
  const setting = (key: string) => {
    try { return localStorage.getItem('cardrive.rails.' + key); } catch { return null; }
  };
  function rememberSetting(key: string, value: string) {
    try { localStorage.setItem('cardrive.rails.' + key, value); } catch {}
  }
  autoRight.checked = setting('autoRight') !== 'false';
  const strength = Number(setting('magnet') ?? 50);
  magnet.value = String(Number.isFinite(strength) ? Math.min(100, Math.max(0, strength)) : 50);
  const opponents = setting('rivals') ?? '0';
  rivalCount.value = ['0', '1', '2', '3'].includes(opponents) ? opponents : '0';
  botLevel.value = botDifficulty(setting('botDifficulty'));
  botLevel.onchange = () => rememberSetting('botDifficulty', botLevel.value);
  const mapToggle = button('race-map-toggle');
  const mapRatio = find<HTMLSelectElement>('map-ratio');
  const savedRatio = setting('mapRatio');
  mapRatio.value = Array.from(mapRatio.options).some(option => option.value === savedRatio) ? savedRatio! : 'auto';
  function applyMapRatio() {
    const panel = find('race');
    if (mapRatio.value === 'auto') panel.style.removeProperty('--map-ratio');
    else {
      const [width, height] = mapRatio.value.split(':').map(Number);
      panel.style.setProperty('--map-ratio', String(width / height));
    }
  }
  applyMapRatio();
  mapRatio.onchange = () => { applyMapRatio(); rememberSetting('mapRatio', mapRatio.value); };
  function showMap(visible: boolean) {
    mapContents.hidden = !visible;
    mapToggle.setAttribute('aria-expanded', String(visible));
  }
  showMap(setting('raceMap') !== 'hidden');
  mapToggle.onclick = () => {
    showMap(mapContents.hidden);
    rememberSetting('raceMap', mapContents.hidden ? 'hidden' : 'visible');
  };
  function migrateTrack(track: Layout): Layout {
    if ((track.lanes ?? 1) === 1) return track;
    const shuffles = track.pieces.filter(part => part.kind === 'shuffle');
    const where = track.pieces.indexOf(shuffles[0]);
    if (shuffles.length !== 1 || where >= track.pieces.length - 1
      || !(where === 0 || where === 1 && track.pieces[0].kind === 'start')) return track;
    const updated = { ...track, pieces: [...track.pieces.filter(part => part.kind !== 'shuffle'), ...shuffles] };
    const net = compileLayout(updated);
    return net.closed ? { ...updated, board: track.board ? centerBoard(net) : undefined } : track;
  }
  function showMagnet() {
    find('magnet-value').textContent = magnet.value + '% · ' + adhesion(+magnet.value).normal.toFixed(1) + ' Н';
  }
  showMagnet();
  const undo: Layout[] = [], redo: Layout[] = [];
  const dialog = find<HTMLDialogElement>('save-dialog');
  const lastTrack = history().find(item => item.layout.board)?.layout;
  let layout = lastTrack ? migrateTrack(lastTrack) : buildTrack(222, 8, 4, 50, 16418, ['bridge', 'chicane', 'spiral', 'asyncLoop']).layout;
  let course = compileLayout(layout);
  let collision: RoadCollision | undefined;
  let driver = new Driver(course.courses, bestLap(layout), +magnet.value, course.count, 0, course.shift);
  let rivals: Driver[] = [];
  let entrants: Driver[] = [];
  let controllers: ReturnType<typeof botController>[] = [];
  let telemetry: ReturnType<typeof playerTelemetry> | undefined;
  let contact: ReturnType<typeof crossingContacts> | undefined;
  let raceDifficulty = botDifficulty(botLevel.value);
  function prepareBots() {
    controllers = [];
    telemetry = undefined;
    if (!rivals.length) return;
    const plans = drivingPlans(course.courses, driver.magnet, course.shift);
    controllers = rivals.map((_, index) => botController(plans, raceDifficulty, index));
    if (raceDifficulty === 'adaptive') telemetry = playerTelemetry(plans);
  }
  let launched = false;
  let resumable = false;
  let screen: Screen = 'menu';
  const navigation: Screen[] = [];
  let resumeCamera: Mode = 'chase';
  let selected = -1;
  let camera: Mode = 'free';
  let recordWritten = driver.best;
  let clock = performance.now(), budget = 0, hudTime = 0;
  let storageError = '';
  let validation: { network: Network; magnet: number; issue: string } | undefined;
  let lanActive: { layout: Layout; network: Network; playback: LanPlayback } | null = null;
  const lan = lanPanel({
    tracks: () => [{ name: 'Текущая трасса · ' + layout.name, layout }, ...saved().map(item => ({ name: item.layout.name, layout: item.layout }))],
    launch(track, playback) {
      const network = compileLayout(track, false, true);
      lanActive = { layout: track, network, playback };
      graphics.replace(network, track);
      open('race');
    },
    end() { if (lanActive) backToRoom(); },
    isLobby: () => screen === 'multiplayer',
  });

  graphics.replace(course, layout);
  graphics.setMode('free', true);
  graphics.focus();

  function cameraMode(mode: Mode) {
    camera = mode;
    if (screen === 'race') resumeCamera = mode;
    graphics.setMode(mode, screen !== 'race');
    button('camera').textContent = cameraNames[mode];
    if (mode === 'free') graphics.focus(screen === 'editor' && selected >= 0 ? selected : undefined);
  }
  function trackIssue() {
    if (course.issue) return course.issue;
    const strength = +magnet.value;
    if (validation?.network !== course || validation.magnet !== strength) {
      validation = {
        network: course, magnet: strength,
        issue: layout.board && !fitsBoard(course, layout.board) ? 'Трасса выходит за пределы площадки.'
          : course.courses.every(lane => isDriveable(lane.points, strength, true)) ? ''
          : 'На выбранной силе магнита есть участок без достижимой безопасной скорости. Смягчите геометрию или увеличьте магнит.',
      };
    }
    return validation.issue;
  }
  function note(message = '') {
    const panel = find(screen + '-info');
    if (panel) panel.textContent = message || storageError || (trackIssue() || layout.pieces.length + ' элементов · замкнутый маршрут');
  }
  function recordHistory() {
    storageError = store(layout, 'history') ? '' : 'Браузер не сохранил историю. Трассу можно экспортировать в JSON.';
  }
  function change(next: Layout, record: boolean, focus = true, prepared?: Network) {
    layout = next;
    course = prepared ?? compileLayout(layout);
    collision = undefined;
    resumable = false;
    if (record) recordHistory();
    resetRace();
    graphics.replace(course, layout);
    if (focus) graphics.focus();
    redrawLabels();
    note();
  }
  function resetRace() {
    if (screen === 'race' && course.closed) {
      collision ??= new RoadCollision(course.courses, course.count > 1 ? { course: course.base, piece: layout.pieces.length - 1 } : undefined);
      resumable = true;
    }
    const racing = screen === 'race' && course.closed && !lanActive;
    const grid = racing ? startLanes(course.count) : [0];
    driver = new Driver(course.courses, bestLap(layout), +magnet.value, course.count, grid[0], course.shift, collision);
    driver.autoRight = autoRight.checked;
    launched = false;
    const amount = Math.min(course.count - 1, +rivalCount.value || 0);
    rivals = racing ? grid.slice(1, amount + 1).map(lane =>
      new Driver(course.courses, null, +magnet.value, course.count, lane, course.shift, collision)) : [];
    raceDifficulty = botDifficulty(botLevel.value);
    prepareBots();
    entrants = [driver, ...rivals];
    contact = rivals.length && course.count > 1 ? crossingContacts(entrants, layout.pieces.length - 1) : undefined;
    if (racing) {
      map.trace(course);
      map.update(driver, rivals);
      updateHud(driver, rivals);
    }
    recordWritten = driver.best;
    budget = 0;
    hudTime = 0;
  }
  function clearControls() {
    if (lanActive) lan.client.input(false, true);
    keys.clear();
    pedalKeys.clear();
    for (const key of ['gas', 'brake'] as const) {
      pedalPointers[key].clear();
      syncPedal(key);
    }
  }
  function redrawLabels() {
    const displayed = lanActive?.layout ?? layout;
    find('course-tag').textContent = displayed.name + ' · ' + displayed.pieces.length + ' эл. · ' + (lanActive?.network.count ?? course.count) + ' дор.';
    document.querySelectorAll<HTMLButtonElement>('[data-open=race]').forEach(node => {
      node.disabled = screen !== 'menu' && !!trackIssue();
      node.title = trackIssue();
    });
  }
  function open(next: Screen, returning = false) {
    if (next === 'race' && !lanActive && trackIssue()) {
      open('editor');
      note(trackIssue());
      return;
    }
    if (!returning && next !== screen) navigation.push(screen);
    clearControls();
    if (next !== 'race' && lanActive) {
      lanActive = null;
      graphics.replace(course, layout);
    }
    screen = next;
    button('restart').textContent = lanActive ? 'В комнату' : 'Перезапуск';
    fullscreen.hidden = next !== 'race' || !document.fullscreenEnabled;
    find('race-map-panel').hidden = next !== 'race' || !!lanActive;
    button('back').hidden = !navigation.length;
    for (const name of sectionNames) find(name).hidden = name !== next;
    if (next === 'race') {
      if (!lanActive && (!returning || !resumable)) resetRace();
      cameraMode(returning ? resumeCamera : 'chase');
    } else {
      cameraMode('free');
    }
    if (next === 'editor') renderEditor();
    if (next === 'library') renderLibrary();
    if (next === 'multiplayer') void lan.show();
    redrawLabels();
    if (next !== 'multiplayer') note();
  }
  function renderEditor() {
    trackName.value = layout.name;
    lanes.value = String(course.count);
    button('undo').disabled = undo.length === 0;
    button('redo').disabled = redo.length === 0;
    const shuffle = find('palette').querySelector<HTMLButtonElement>('[data-piece=shuffle]');
    if (shuffle) shuffle.disabled = course.count === 1 || layout.pieces.some(part => part.kind === 'shuffle');
    const options = document.createDocumentFragment();
    layout.pieces.forEach((piece, i) => {
      const unsafe = course.problems.has(i);
      const value = new Option((unsafe ? '⚠ ' : '') + (i + 1) + '. ' + kinds[piece.kind], String(i));
      if (unsafe) value.style.color = '#ff7a8b';
      options.append(value);
    });
    list.replaceChildren(options);
    selected = Math.min(selected, layout.pieces.length - 1);
    list.selectedIndex = selected;
    const piece = layout.pieces[selected];
    const fixed = !piece || piece.stock === true;
    editorLength.disabled = fixed || piece.kind === 'join';
    editorAngle.disabled = fixed || !['turn', 'spiral', 'bank', 'hairpin', 'chicane', 'vertical'].includes(piece.kind);
    radius.disabled = fixed || !['turn', 'bank', 'hairpin', 'spiral', 'vertical', 'loop', 'doubleLoop', 'asyncLoop'].includes(piece.kind);
    rise.disabled = fixed || !['spiral', 'bridge', 'jump', 'wave', 'climb', 'descent'].includes(piece.kind);
    bank.disabled = fixed || !['bank', 'spiral'].includes(piece.kind);
    radius.value = piece?.radius?.toFixed(1) ?? '';
    rise.value = piece?.rise?.toFixed(1) ?? '';
    bank.value = piece?.bank?.toFixed(1) ?? '';
    editorLength.min = piece?.spline ? '1' : '3';
    editorLength.max = piece?.spline ? '12000' : '120';
    editorLength.value = piece ? String(Number(piece.length.toFixed(1))) : '';
    editorAngle.value = piece ? String(Number(piece.angle.toFixed(1))) : '';
    button('rotate').disabled = !piece || ['join', 'shuffle', 'start'].includes(piece.kind);
    button('mirror').disabled = !piece?.stock || !(['turn', 'bank', 'hairpin', 'taperLoop'].includes(piece.kind) || isTurnModule(piece.kind));
    button('delete').disabled = !piece;
    button('move-up').disabled = !canMove(-1);
    button('move-down').disabled = !canMove(1);
    button('close-track').disabled = course.closed || !layout.pieces.length;
    if (selected >= 0) graphics.focus(selected);
    note();
  }
  function edit(mutator: (pieces: Piece[]) => void) {
    const previousSelection = selected;
    const pieces = layout.pieces.map(p => ({ ...p }));
    mutator(pieces);
    const next = { ...layout, pieces: pieces.filter(p => p.kind !== 'join') };
    const fit = compileLayout(next);
    if (next.board && !fitsBoard(fit, next.board)) {
      selected = previousSelection;
      renderEditor();
      note('Деталь выходит за пределы площадки 840 × 840 м.');
      return;
    }
    remember();
    change(next, true, false, fit);
    renderEditor();
  }
  function remember() {
    undo.push(layout);
    if (undo.length > 35) undo.shift();
    redo.length = 0;
  }
  function restore(source: Layout[], destination: Layout[]) {
    const previous = source.pop();
    if (!previous) return;
    destination.push(layout);
    selected = -1;
    change(previous, true);
    renderEditor();
  }
  function canMove(delta: number) {
    const piece = layout.pieces[selected], target = layout.pieces[selected + delta];
    const pinned = ['join', 'shuffle', 'start'];
    return !!piece && !!target && !pinned.includes(piece.kind) && !pinned.includes(target.kind);
  }
  function move(delta: number) {
    if (!canMove(delta)) return;
    edit(pieces => {
      const to = selected + delta;
      [pieces[selected], pieces[to]] = [pieces[to], pieces[selected]];
      selected = to;
    });
  }
  function renderLibrary() {
    for (const [id, tracks] of [['saved-list', saved()], ['history-list', history()]] as const) {
      const container = find(id);
      container.replaceChildren();
      if (!tracks.length) {
        const empty = document.createElement('p');
        empty.textContent = 'Трасс пока нет.';
        container.append(empty);
      }
      for (const item of tracks) {
        const row = document.createElement('div');
        row.className = 'entry';
        const load = document.createElement('button');
        load.textContent = item.layout.name;
        const details = document.createElement('small');
        details.textContent = item.layout.pieces.length + ' эл. · ' + new Date(item.date).toLocaleString('ru', { dateStyle: 'short', timeStyle: 'short' });
        load.append(details);
        load.onclick = () => {
          selected = -1;
          undo.length = redo.length = 0;
          change(migrateTrack(item.layout), false);
          open('editor');
        };
        row.append(load);
        const backup = document.createElement('button');
        backup.textContent = 'JSON';
        backup.setAttribute('aria-label', 'Экспорт «' + item.layout.name + '»');
        backup.onclick = () => exportLayout(item.layout);
        row.append(backup);
        if (id === 'saved-list') {
          const remove = document.createElement('button');
          remove.textContent = '×';
          remove.setAttribute('aria-label', 'Удалить «' + item.layout.name + '»');
          remove.onclick = () => { forget(item.id); renderLibrary(); };
          row.append(remove);
        }
        container.append(row);
      }
    }
  }
  for (const kind of editorPalette) {
    const title = kinds[kind];
    const add = document.createElement('button');
    add.type = 'button';
    const icon = document.createElement('canvas');
    icon.width = 50;
    icon.height = 30;
    const ink = icon.getContext('2d')!;
    const plans = compileLayout({ name: title, pieces: [stockPiece(kind)], lanes: kind === 'shuffle' ? 2 : 1 }, false).courses;
    const sketch = plans[plans.length - 1].points.map(p => [
      p.position.z + p.position.x * .48, p.position.x * .37 - p.position.y,
    ]);
    const extent = Math.max(1, ...sketch.map(([x, y]) => Math.hypot(x, y)));
    ink.strokeStyle = '#' + (elementColors[kind] ?? 0x5cd9d0).toString(16).padStart(6, '0');
    ink.lineWidth = 3;
    ink.lineCap = 'round';
    ink.beginPath();
    for (const [x, y] of sketch) ink.lineTo(7 + x / extent * 35, 18 + y / extent * 24);
    ink.stroke();
    add.append(icon, document.createTextNode(title));
    add.dataset.piece = kind;
    const insertion = () => {
      if (kind === 'start') return 0;
      if (kind === 'shuffle') return layout.pieces.length;
      const terminal = layout.pieces.findIndex(p => p.kind === 'join' || p.kind === 'shuffle');
      const editableEnd = terminal < 0 ? layout.pieces.length : terminal;
      return selected >= 0 ? Math.min(selected + 1, editableEnd) : editableEnd;
    };
    add.onpointerenter = add.onfocus = () => graphics.preview(stockPiece(kind), insertion());
    add.onpointerleave = add.onblur = () => graphics.preview();
    add.onclick = () => {
      if (layout.pieces.length >= MAX_PIECES) { note('Достигнут предел числа элементов.'); return; }
      if (kind === 'shuffle' && (course.count === 1 || layout.pieces.some(p => p.kind === 'shuffle'))) return;
      const at = insertion();
      if (kind === 'start' && layout.pieces.some(p => p.kind === kind)) { note('Старт / финиш уже добавлен.'); return; }
      edit(pieces => {
        selected = at;
        pieces.splice(selected, 0, stockPiece(kind));
      });
    };
    find('palette').append(add);
  }
  const editorPointers = new Map<number, {x: number; y: number}>();
  let editorGesture = false;
  graphics.element.addEventListener('pointerdown', e => {
    if (screen !== 'editor') return;
    if (!editorPointers.size) editorGesture = false;
    editorPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (editorPointers.size > 1) editorGesture = true;
  });
  graphics.element.addEventListener('pointercancel', e => { editorPointers.delete(e.pointerId); });
  graphics.element.addEventListener('pointerup', e => {
    const press = editorPointers.get(e.pointerId);
    editorPointers.delete(e.pointerId);
    if (screen !== 'editor' || editorGesture || !press || e.button !== 0 || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) return;
    const piece = graphics.pick(e.clientX, e.clientY);
    if (piece < 0) return;
    selected = piece;
    renderEditor();
  });
  list.addEventListener('change', () => { selected = list.selectedIndex; renderEditor(); });
  button('move-up').onclick = () => move(-1);
  button('move-down').onclick = () => move(1);
  button('rotate').onclick = () => edit(pieces => { pieces[selected].rotation = (pieces[selected].rotation + 90) % 360; });
  button('mirror').onclick = () => edit(pieces => {
    const piece = pieces[selected];
    pieces[selected] = { ...stockPiece(piece.kind, -Math.sign(piece.angle)), rotation: piece.rotation };
  });
  button('delete').onclick = () => edit(pieces => { pieces.splice(selected, 1); });
  editorLength.onchange = () => { if (!editorLength.disabled && editorLength.checkValidity()) edit(pieces => { pieces[selected].length = editorLength.valueAsNumber; delete pieces[selected].radius; }); };
  editorAngle.onchange = () => { if (!editorAngle.disabled && editorAngle.checkValidity()) edit(pieces => { pieces[selected].angle = editorAngle.valueAsNumber; delete pieces[selected].controls; delete pieces[selected].spline; delete pieces[selected].localControls; }); };
  button('undo').onclick = () => restore(undo, redo);
  button('redo').onclick = () => restore(redo, undo);
  lanes.onchange = () => {
    const next = { ...layout, lanes: +lanes.value, pieces: +lanes.value === 1
      ? layout.pieces.filter(piece => piece.kind !== 'shuffle') : layout.pieces };
    const fit = compileLayout(next);
    if (next.board && !fitsBoard(fit, next.board)) {
      lanes.value = String(course.count);
      note('Дополнительные дорожки выходят за пределы площадки.');
      return;
    }
    remember();
    change(next, true, false, fit);
    renderEditor();
  };
  for (const [field, key] of [[radius, 'radius'], [rise, 'rise'], [bank, 'bank']] as const) {
    field.onchange = () => { if (!field.disabled && field.checkValidity()) edit(pieces => { pieces[selected][key] = field.value ? field.valueAsNumber : undefined;
      if (key === 'radius') { delete pieces[selected].controls; delete pieces[selected].spline; delete pieces[selected].localControls; } }); };
  }
  trackName.onchange = () => {
    remember();
    layout = { ...layout, name: trackName.value.trim() || 'Без названия' };
    recordHistory();
    redrawLabels();
    note();
  };
  button('fit').onclick = () => graphics.focus();
  button('blank').onclick = () => {
    recordHistory();
    selected = -1;
    remember();
    change({ name: 'Новая трасса', pieces: [], lanes: course.count, board: [0, 0] }, false);
    renderEditor();
  };
  button('close-track').onclick = () => {
    const tail = course.count > 1 ? layout.pieces.find(piece => piece.kind === 'shuffle') ?? stockPiece('shuffle') : undefined;
    const parts = layout.pieces.filter(piece => piece.kind !== 'join' && piece.kind !== 'shuffle');
    const check = (pieces: Piece[]) => {
      if (pieces.length > MAX_PIECES) return false;
      const fit = compileLayout({ ...layout, pieces });
      return fit.closed && (!layout.board || fitsBoard(fit, layout.board));
    };
    const result = layout.board ? closeStockStraights(parts, check, tail) : autoClose(parts, course.count, check, tail);
    if (!result) {
      note('Не найден безопасный стык. Измените последние элементы или разведите участки трассы.');
      return;
    }
    remember();
    selected = -1;
    change({ ...layout, pieces: result }, true);
    renderEditor();
  };
  function backToRoom() {
    if (navigation.at(-1) === 'multiplayer') navigation.pop();
    open('multiplayer', true);
  }
  button('home').onclick = () => { if (lanActive) backToRoom(); else open('menu'); };
  button('back').onclick = () => {
    if (lanActive) { backToRoom(); return; }
    const previous = navigation.pop();
    if (previous) open(previous, true);
  };
  button('camera').onclick = () => cycleCamera();
  fullscreen.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      fullscreen.hidden = true;
    }
  };
  document.addEventListener('fullscreenchange', () => {
    const active = Boolean(document.fullscreenElement);
    fullscreen.setAttribute('aria-pressed', String(active));
    const label = active ? 'Выйти из полноэкранного режима' : 'На весь экран';
    fullscreen.setAttribute('aria-label', label);
    fullscreen.title = label;
  });
  button('restart').onclick = () => {
    if (lanActive) { backToRoom(); return; }
    clearControls(); resetRace(); graphics.setMode(camera);
  };
  function recoverCar() {
    if (lanActive) lan.client.input(false, true, true);
    else driver.recover();
  }
  button('recover').onclick = recoverCar;
  function cycleCamera() {
    if (screen !== 'race') { graphics.focus(); return; }
    const modes: Mode[] = ['chase', 'first', 'free'];
    cameraMode(modes[(modes.indexOf(camera) + 1) % modes.length]);
  }
  const pieceCount = input('piece-count');
  const generatorLanes = find<HTMLSelectElement>('generator-lanes');
  const savedDifficulty = Number(setting('difficulty') ?? difficulty.value);
  if (Number.isInteger(savedDifficulty) && savedDifficulty >= 1 && savedDifficulty <= 10) difficulty.value = String(savedDifficulty);
  const savedCount = Number(setting('pieceCount') ?? pieceCount.value);
  if (Number.isInteger(savedCount) && savedCount >= +pieceCount.min && savedCount <= +pieceCount.max) pieceCount.value = String(savedCount);
  const savedLanes = setting('generatorLanes') ?? generatorLanes.value;
  if (['1', '2', '3', '4'].includes(savedLanes)) generatorLanes.value = savedLanes;
  pieceCount.onchange = () => { if (pieceCount.checkValidity()) rememberSetting('pieceCount', pieceCount.value); };
  generatorLanes.onchange = () => rememberSetting('generatorLanes', generatorLanes.value);
  const savedParts = new Set((setting('requiredParts') ?? '').split(','));
  const checks = palette.map(kind => {
    const label = document.createElement('label');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = savedParts.has(kind);
    check.onchange = () => rememberParts();
    label.append(check, document.createTextNode(kinds[kind]));
    find('generator-parts').append(label);
    return { kind, check };
  });
  function rememberParts() {
    rememberSetting('requiredParts', checks.filter(({ check }) => check.checked).map(({ kind }) => kind).join(','));
  }
  for (const [id, checked] of [['all-parts', true], ['no-parts', false]] as const) button(id).onclick = () => {
    checks.forEach(({ check }) => { check.checked = checked; });
    rememberParts();
  };
  function showDifficulty() {
    find('difficulty-value').textContent = difficulty.value;
  }
  showDifficulty();
  difficulty.oninput = () => { showDifficulty(); rememberSetting('difficulty', difficulty.value); };
  find<HTMLFormElement>('generator').onsubmit = async e => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const submit = button('run-generation');
    if (submit.disabled) return;
    const size = pieceCount.valueAsNumber;
    const level = difficulty.valueAsNumber;
    const laneCount = +generatorLanes.value;
    const info = find('generate-info');
    const spinner = find('generation-busy');
    const status = (message: string) => { info.textContent = message; };
    const nextPaint = () => new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
    for (const field of form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input, select, button')) field.disabled = true;
    form.setAttribute('aria-busy', 'true');
    spinner.hidden = false;
    try {
      const selectedKinds = checks.filter(({ check }) => check.checked).map(({ kind }) => kind);
      const candidates = planTracks(size, level, laneCount, +magnet.value, Date.now(), selectedKinds);
      let result = candidates.next();
      while (!result.done) {
        status('Построение трассы · попытка ' + result.value);
        await nextPaint();
        result = candidates.next();
      }
      const { layout: generated, network } = result.value;
      selected = -1;
      undo.length = redo.length = 0;
      change(generated, true, true, network);
      status(generated.pieces.length + ' элементов · сложность ' + level + ' · ' + network.count + ' дор. · замкнута'
        + (storageError ? ' · ' + storageError : ''));
    } catch (error) {
      status((error as Error).message + ' Осталась предыдущая трасса.');
    } finally {
      for (const field of form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input, select, button')) field.disabled = false;
      form.removeAttribute('aria-busy');
      spinner.hidden = true;
    }
  };
  document.querySelectorAll<HTMLButtonElement>('[data-lan]').forEach(node => {
    node.onclick = () => { lan.setMode(node.dataset.lan === 'join' ? 'join' : 'create'); open('multiplayer'); };
  });
  document.querySelectorAll<HTMLButtonElement>('[data-open]').forEach(node => {
    node.onclick = () => open(node.dataset.open as Screen);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-save]').forEach(node => {
    node.onclick = () => {
      if (!layout.pieces.length) { note('Добавьте хотя бы один элемент.'); return; }
      input('save-name').value = layout.name;
      dialog.showModal();
    };
  });
  button('cancel-save').onclick = () => dialog.close();
  find<HTMLFormElement>('save-form').onsubmit = e => {
    e.preventDefault();
    const name = input('save-name').value.trim();
    if (!name) return;
    const next = { ...layout, name };
    dialog.close();
    if (store(next, 'saved')) {
      layout = next;
      recordHistory();
      if (screen === 'editor') renderEditor();
      redrawLabels();
      note(storageError || 'Трасса сохранена.');
    } else note('Не удалось сохранить трассу. Экспортируйте её в JSON из раздела сохранений.');
  };
  button('export-track').onclick = () => exportLayout(layout);
  button('import-track').onclick = () => input('file').click();
  input('file').onchange = async () => {
    const file = input('file').files?.[0];
    if (!file) return;
    try {
      if (file.size > 2e6) throw new Error('Файл трассы слишком большой.');
      selected = -1;
      change(migrateTrack(parseLayout(await file.text())), true);
      open('editor');
    } catch (error) { note((error as Error).message); }
    input('file').value = '';
  };
  magnet.oninput = () => {
    showMagnet();
    driver.magnet = +magnet.value;
    driver.balance = null;
    for (const rival of rivals) rival.magnet = driver.magnet;
    redrawLabels();
    rememberSetting('magnet', magnet.value);
  };
  magnet.onchange = prepareBots;
  rivalCount.onchange = () => rememberSetting('rivals', rivalCount.value);
  autoRight.onchange = () => {
    driver.autoRight = autoRight.checked;
    rememberSetting('autoRight', String(autoRight.checked));
  };
  const quality = find<HTMLSelectElement>('quality');
  const resolution = find<HTMLSelectElement>('resolution');
  const oldQuality = setting('quality');
  const oldResolution = setting('resolution');
  quality.value = oldQuality === 'fast' || oldQuality === 'high' ? oldQuality : 'auto';
  resolution.value = oldResolution && ['1', '0.75', '0.6'].includes(oldResolution) ? oldResolution : 'auto';
  function adjustGraphics() {
    const mode = quality.value === 'high' || quality.value === 'fast' ? quality.value : 'auto';
    graphics.quality(mode, resolution.value === 'auto' ? null : Number(resolution.value));
  }
  adjustGraphics();
  quality.onchange = () => { adjustGraphics(); rememberSetting('quality', quality.value); };
  resolution.onchange = () => { adjustGraphics(); rememberSetting('resolution', resolution.value); };
  for (const key of ['gas', 'brake'] as const) {
    const pedal = button(key);
    pedal.onpointerdown = event => {
      if (event.button !== 0 || screen !== 'race') return;
      event.preventDefault();
      pedal.setPointerCapture(event.pointerId);
      pedalPointers[key].add(event.pointerId);
      syncPedal(key);
    };
    pedal.onpointerup = pedal.onpointercancel = pedal.onlostpointercapture = event => {
      pedalPointers[key].delete(event.pointerId);
      syncPedal(key);
    };
    pedal.oncontextmenu = event => event.preventDefault();
    pedal.onkeydown = pedal.onkeyup = event => {
      if (event.code !== 'Space' && event.code !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === 'keydown') pedalKeys.add(key);
      else pedalKeys.delete(key);
      syncPedal(key);
    };
    pedal.onblur = () => { pedalKeys.delete(key); syncPedal(key); };
  }
  const driveKeys = ['KeyW', 'KeyS', 'ArrowUp', 'ArrowDown', 'Space'];
  window.addEventListener('keydown', event => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || dialog.open) return;
    if (screen === 'race' && driveKeys.includes(event.code)) {
      event.preventDefault();
      keys.add(event.code);
    }
    if (event.repeat) return;
    if (event.code === 'Escape' && screen !== 'menu') { if (lanActive) backToRoom(); else open('menu'); }
    if (event.code === 'KeyC' && screen === 'race') cycleCamera();
    if (event.code === 'KeyR' && screen === 'race') recoverCar();
  });
  window.addEventListener('keyup', event => keys.delete(event.code));
  window.addEventListener('blur', clearControls);
  window.addEventListener('pagehide', clearControls);
  window.addEventListener('offline', clearControls);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearControls(); });

  const risk = find<HTMLProgressElement>('risk');
  const holdForce = find<HTMLProgressElement>('hold-force');
  const pushForce = find<HTMLProgressElement>('push-force');
  const speed = find('speed');
  const forceColors = ['#91e789', '#ffe274', '#ff994d', '#ff5e65'];
  const forceThresholds = [.32, .56, .76, .96];
  const progress = find<HTMLProgressElement>('progress');
  function updateHud(driver: RaceReadout, rivals: RaceReadout[], online?: OnlineCar) {
    const value = driver.state === 'crashed' ? 1 : Math.min(1, driver.risk);
    const band = driver.state === 'crashed' ? Math.max(1, riskBand(value)) : riskBand(value);
    const danger = [['Безопасно', '#91e789'], ['Повышен', '#ffe274'], ['Критично', '#ff994d'], ['Высокий риск', '#ff5e65']][band];
    risk.value = value;
    const point = driver.course.points[pointIndex(driver.course, driver.distance)];
    const balance = driver.balance ?? (point && !driver.jumping && driver.state !== 'crashed' ? margin(point, driver.speed, driver.magnet) : null);
    const chance = balance?.atLimit ? riskChances[riskBand(balance.risk)] : 0;
    find('danger').textContent = driver.state === 'crashed' ? 'Вылет'
      : danger[0] + ' · ' + Math.round(chance * 100) + '%';
    find('danger').style.color = danger[1];
    const forward = find<HTMLProgressElement>('ahead-risk');
    const futureBand = riskBand(driver.aheadRisk);
    const warning = [['Безопасно', '#91e789'], ['Снизьте скорость', '#ffe274'], ['Тормозите', '#ff994d'], ['Высокая нагрузка', '#ff5e65']][futureBand];
    forward.value = Math.min(1, driver.aheadRisk);
    forward.style.setProperty('--value', warning[1]);
    find('ahead').textContent = driver.aheadRisk > 1.02 ? 'Нужен тормоз · перегрузка'
      : warning[0] + ' · ' + Math.round(riskChances[futureBand] * 100) + '%';
    find('ahead').style.color = warning[1];
    const hold = balance?.hold ?? 0, push = balance?.push ?? 0;
    const scale = Math.max(20, Math.ceil(Math.max(hold, push) / 10) * 10);
    holdForce.max = pushForce.max = scale;
    holdForce.value = hold;
    pushForce.value = push;
    find('hold-value').textContent = balance ? hold.toFixed(1) + ' Н' : '—';
    find('push-value').textContent = balance ? push.toFixed(1) + ' Н' : '—';
    find('force-axis').textContent = balance ? (balance.normal ? 'Отрыв' : 'Поперёк') : 'В воздухе';
    speed.textContent = String(Math.round(driver.speed * 3.6));
    const upper = forceThresholds.findIndex(threshold => value < threshold);
    let speedColor = forceColors[upper < 0 ? 3 : 0];
    if (upper > 0) {
      const ratio = (value - forceThresholds[upper - 1]) / (forceThresholds[upper] - forceThresholds[upper - 1]);
      speedColor = 'color-mix(in srgb, ' + forceColors[upper - 1] + ', ' + forceColors[upper] + ' ' + (ratio * 100) + '%)';
    }
    speed.style.color = speedColor;
    risk.style.setProperty('--value', speedColor);
    find('laps').textContent = Math.min(driver.required, driver.laps + 1) + ' / ' + driver.required;
    find('lane').textContent = 'ABCD'[driver.lane];
    find('race-magnet').textContent = driver.magnet + '%';
    find('race-time').textContent = timeText(driver.elapsed);
    find('placing').hidden = !rivals.length;
    const distance = driver.laps + driver.distance / Math.max(1, driver.course.length);
    const ahead = rivals.filter(rival => (rival.state === 'finished' || driver.state === 'finished')
      ? rival.state === 'finished' && (driver.state !== 'finished' || rival.elapsed < driver.elapsed)
      : rival.laps + rival.distance / Math.max(1, rival.course.length) > distance).length;
    find('position').textContent = (online?.place ?? ahead + 1) + ' / ' + (rivals.length + 1);
    button('recover').hidden = driver.state !== 'crashed';
    find('lap-time').textContent = timeText(driver.lapTime);
    find('best').textContent = driver.best === null ? '—' : timeText(driver.best);
    progress.value = driver.course.length ? Math.min(1, driver.distance / driver.course.length) : 0;
    find('percent').textContent = Math.floor(progress.value * 100) + '%';
    const countdown = online && lan.race?.phase === 'countdown' ? Math.ceil(lan.race.countdown) : 0;
    find('race-banner').textContent = online && !lan.client.online ? 'Переподключение к хосту…'
      : countdown ? String(countdown) : online && online.place !== null ? 'Финиш · место ' + online.place
      : driver.state === 'ready' ? (matchMedia('(pointer: coarse)').matches ? 'Удерживайте «Газ», чтобы начать' : 'W или ↑, чтобы начать') :
      driver.state === 'crashed' ? driver.reason + ' · R — вернуться на трассу' :
      driver.state === 'finished' ? (ahead ? 'Финиш · место ' + (ahead + 1) : rivals.length ? 'Победа!' : 'Заезд завершён') : '';
  }

  function animate(now: number) {
    const dt = Math.min(.075, Math.max(0, (now - clock) / 1000));
    clock = now;
    if (!document.hidden) {
      const brake = pedals.brake || keys.has('KeyS') || keys.has('ArrowDown') || keys.has('Space');
      if (screen === 'race') {
        const gas = pedals.gas || keys.has('KeyW') || keys.has('ArrowUp');
        if (lanActive) {
          const lobby = lan.lobby;
          if (lobby) {
            if (lobby.phase === 'racing') lan.client.input(gas, brake);
            const cars = lanActive.playback.sample(now, lanActive.network.courses, lobby.settings);
            const player = cars.find(car => car.id === lan.client.session?.player);
            if (player) {
              const others = cars.filter(car => car !== player);
              hudTime += dt;
              if (hudTime > .035) { hudTime = 0; updateHud(player, others, player); }
              graphics.frame(player, dt, player.braking ?? false, others);
            }
          }
          requestAnimationFrame(animate);
          return;
        }
        if (gas && !launched) {
          launched = true;
          driver.state = 'driving';
          for (const rival of rivals) rival.state = 'driving';
        }
        budget += dt;
        while (budget >= 1 / 120) {
          driver.step({ gas, brake }, 1 / 120);
          if (launched && rivals.length) {
            telemetry?.update(driver, brake, 1 / 120);
            rivals.forEach((rival, i) => {
              const progress = raceProgress(rival);
              let nearby = 0;
              for (const other of entrants) {
                if (other === rival || other.state === 'finished' || other.state === 'crashed') continue;
                const gap = (raceProgress(other) - progress) * rival.course.length;
                if (Math.abs(gap) < 30 && (!nearby || Math.abs(gap) < Math.abs(nearby))) nearby = gap;
              }
              const pressure = nearby ? (1 - Math.abs(nearby) / 30) * Math.sign(nearby) : 0;
              rival.step(controllers[i](rival, 1 / 120, telemetry?.skill ?? .5, pressure), 1 / 120);
            });
            contact?.(1 / 120);
          }
          budget -= 1 / 120;
        }
        if (driver.best !== null && driver.best !== recordWritten) {
          recordWritten = driver.best;
          bestLap(layout, driver.best);
        }
        hudTime += dt;
        if (hudTime > .035) {
          hudTime = 0;
          updateHud(driver, rivals);
          if (!mapContents.hidden) map.update(driver, rivals);
        }
      }
      graphics.frame(driver, dt, brake, screen === 'race' ? rivals : []);
    }
    requestAnimationFrame(animate);
  }
  open(new URLSearchParams(location.search).has('lan') ? 'multiplayer' : 'menu');
  requestAnimationFrame(animate);
}
try { start(); }
catch (error) {
  find('error').hidden = false;
  find('error').textContent = 'CarDrive не запустился. Проверьте поддержку WebGL 2.';
  console.error(error);
}
