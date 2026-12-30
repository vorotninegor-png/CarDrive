import type { Layout } from '../track';
import { LanClient } from './client';
import { LanPlayback } from './playback';
import type { Command, LauncherInfo, Lobby, RaceFrame } from './protocol';

const node = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => node<HTMLButtonElement>(id);
const input = (id: string) => node<HTMLInputElement>(id);
const select = (id: string) => node<HTMLSelectElement>(id);

export function lanPanel(options: {
  tracks: () => { name: string; layout: Layout }[];
  launch: (layout: Layout, playback: LanPlayback) => void;
  end: () => void;
  isLobby: () => boolean;
}) {
  let lobby: Lobby | null = null;
  let race: RaceFrame | null = null;
  let info: LauncherInfo | null = null;
  let mode: 'create' | 'join' = 'create';
  let playback = new LanPlayback();
  let seenEpoch = -1;
  let trackList: ReturnType<typeof options.tracks> = [];
  let previousSettings = '';
  let joining = false;
  const status = (message: string) => { node('multiplayer-info').textContent = message; };

  const client = new LanClient(event => {
    if (event.type === 'closed') {
      lobby = null;
      race = null;
      seenEpoch = -1;
      playback = new LanPlayback();
      options.end();
      status(event.reason ?? 'Соединение с комнатой закрыто.');
      if (mode === 'create') void client.info().then(value => { info = value; render(); });
    } else if (event.type === 'lobby') {
      const wasRacing = lobby !== null && lobby.phase !== 'lobby';
      if (lobby?.epoch !== event.data.epoch) playback = new LanPlayback();
      lobby = event.data;
      if (lobby.phase === 'lobby') {
        race = null;
        if (wasRacing) options.end();
      }
    } else {
      if (event.data.epoch !== lobby?.epoch) return;
      race = event.data;
      playback.push(race, performance.now());
      if (options.isLobby() && seenEpoch !== race.epoch) {
        seenEpoch = race.epoch;
        void openRace();
      }
      if (race.phase !== 'finished') return;
    }
    render();
  }, connected => {
    if (connected) status('Подключено к хосту.');
    else if (client.session) status('Связь потеряна. Переподключение…');
    render();
  });

  function render() {
    const member = lobby?.members.find(p => p.id === client.session?.player);
    const host = lobby?.host === member?.id && member !== undefined;
    const waiting = lobby?.phase === 'lobby';
    node('lan-title').textContent = lobby ? lobby.title : mode === 'create' ? 'Создать комнату' : 'Подключиться к комнате';
    node('lan-enter').hidden = !!lobby;
    node('lan-room').hidden = !lobby;
    input('lan-player').disabled = !!client.session;
    button('lan-create').hidden = mode !== 'create';
    button('lan-create').disabled = joining || !!client.session || !info || info.room;
    button('lan-connect').hidden = mode !== 'join';
    button('lan-connect').disabled = joining || !!client.session;
    node('lan-remote').hidden = mode !== 'join';
    node('lan-port-label').hidden = mode !== 'create';
    node('lan-name-label').hidden = mode !== 'create';
    node('lan-capacity-label').hidden = mode !== 'create';
    if (!lobby) return;

    node('lan-track-name').textContent = lobby.members.length + ' из ' + lobby.capacity + ' игроков · ' + lobby.track.name + ' · ' + lobby.track.lanes + ' дор. · ' + lobby.settings.laps + ' круг.';
    const list = node('lan-members');
    list.replaceChildren(...lobby.members.map(p => {
      const row = document.createElement('li');
      const name = document.createElement('span');
      const state = document.createElement('span');
      name.textContent = p.name + (p.id === lobby?.host ? ' · хост' : '');
      state.textContent = !p.connected ? 'Нет связи' : p.ready ? 'Готов' : 'Ожидает';
      row.append(name, state);
      return row;
    }));
    node('lan-share').hidden = !host;
    if (host) shareAddresses();
    node('lan-host-settings').hidden = !host || !waiting;
    const settings = JSON.stringify(lobby.settings);
    if (settings !== previousSettings) {
      previousSettings = settings;
      input('lan-laps').value = String(lobby.settings.laps);
      input('lan-magnet').value = String(lobby.settings.magnet);
      input('lan-auto-right').checked = lobby.settings.autoRight;
    }
    button('lan-ready').hidden = !waiting;
    button('lan-ready').disabled = !client.online;
    button('lan-ready').textContent = member?.ready ? 'Не готов' : 'Готов';
    button('lan-start').hidden = !host || !waiting;
    button('lan-start').disabled = !client.online || lobby.members.length < 2 || lobby.members.some(p => !p.ready || !p.connected);
    button('lan-watch').hidden = waiting;
    button('lan-stop').hidden = !host || waiting;
    button('lan-stop').textContent = lobby.phase === 'finished' ? 'Новый заезд' : 'Завершить заезд';
    button('lan-stop').disabled = !client.online;
    button('lan-leave').textContent = host ? 'Закрыть комнату' : 'Покинуть комнату';
    const results = node('lan-results');
    results.hidden = race?.phase !== 'finished';
    if (!results.hidden) results.replaceChildren(...(race?.drivers ?? []).slice().sort((a, b) => (a.place ?? 99) - (b.place ?? 99)).map(driver => {
      const row = document.createElement('li');
      const name = lobby?.members.find(p => p.id === driver.id)?.name ?? 'Игрок';
      row.textContent = (driver.place ?? '—') + '. ' + name + ' · ' + driver.elapsed.toFixed(2) + ' с';
      return row;
    }));
  }

  function showAddress() {
    const address = select('lan-share-address').value;
    node('lan-share-text').textContent = address || 'IP не определён автоматически. Узнайте IP телефона или компьютера в настройках сети и добавьте порт комнаты.';
  }

  function shareAddresses() {
    const list = select('lan-share-address');
    const selected = list.value;
    const entries = client.addresses;
    const labels = { tailscale: 'Tailscale', radmin: 'Radmin VPN', lan: 'LAN', wss: 'Tailscale HTTPS' };
    const values = entries.map(item => new Option(item.address + ' · ' + labels[item.kind], item.address));
    if (list.options.length !== values.length || values.some((item, index) => item.text !== list.options[index]?.text)) {
      list.replaceChildren(...values);
    }
    if (entries.some(item => item.address === selected)) list.value = selected;
    node('lan-share-choice').hidden = !entries.length;
    button('lan-copy').hidden = !entries.length;
    node('lan-secure').hidden = !client.serveCommand;
    input('lan-serve-command').value = client.serveCommand ?? '';
    showAddress();
  }

  async function show() {
    trackList = options.tracks();
    select('lan-track-choice').replaceChildren(new Option('Клубная трасса', ''),
      ...trackList.map((item, index) => new Option(item.name, String(index))));
    render();
    info = await client.info();
    if (client.session) {
      client.connect();
      status(client.online ? 'Подключено к хосту.' : 'Восстановление соединения…');
    } else if (mode === 'join') status('Введи адрес комнаты, который показан у хоста.');
    else if (!info) status('Запусти CarDrive-LAN через лаунчер, чтобы открыть порт комнаты.');
    else if (info.room) status('У этого лаунчера уже есть активная комната.');
    else status('Укажи порт и создай комнату.');
    render();
  }

  async function enter() {
    if (joining || client.session) return;
    const name = input('lan-player').value.trim();
    if (!name) { status('Введите имя игрока.'); return; }
    const title = input('lan-name').value.trim();
    if (mode === 'create') {
      if (!title) { status('Введите название комнаты.'); return; }
      if (!input('lan-port').reportValidity()) return;
    }
    joining = true;
    render();
    status(mode === 'create' ? 'Запуск сервера…' : 'Подключение к комнате…');
    try {
      if (mode === 'create') await client.create(name, input('lan-port').valueAsNumber, title, Number(select('lan-capacity').value));
      else await client.join(input('lan-address').value, name);
      status('Подключено к хосту.');
    } catch (error) {
      status((error as Error).message);
    } finally { joining = false; render(); }
  }

  function openRace() {
    if (!lobby || lobby.phase === 'lobby' || !client.session || !options.isLobby()) return;
    try {
      const layout = client.track(lobby.track.revision);
      options.launch(layout, playback);
      status('Трасса получена.');
    } catch (error) { status((error as Error).message); }
  }

  async function send(command: Command) {
    try { await client.command(command); status('Подключено к хосту.'); }
    catch (error) { status((error as Error).message); }
  }

  node<HTMLFormElement>('lan-enter').onsubmit = event => { event.preventDefault(); void enter(); };
  select('lan-share-address').onchange = showAddress;
  button('lan-ready').onclick = () => {
    const p = lobby?.members.find(member => member.id === client.session?.player);
    if (p) void send({ type: 'ready', ready: !p.ready });
  };
  button('lan-start').onclick = () => void send({ type: 'start' });
  button('lan-stop').onclick = () => void send({ type: 'stop' });
  button('lan-watch').onclick = () => void openRace();
  button('lan-leave').onclick = () => client.leave();
  button('lan-refresh').onclick = async () => {
    const refresh = button('lan-refresh');
    refresh.disabled = true;
    const value = await client.info();
    refresh.disabled = false;
    if (value) info = value;
    status(value?.room ? 'Адреса комнаты обновлены.' : 'Лаунчер не ответил. Попробуйте ещё раз.');
    render();
  };
  button('lan-copy').onclick = async () => {
    const address = select('lan-share-address').value;
    try { await navigator.clipboard.writeText(address); status('Адрес скопирован.'); }
    catch { status(address); }
  };
  button('lan-apply-track').onclick = () => {
    const choice = select('lan-track-choice').value;
    void send({ type: 'track', layout: choice === '' ? undefined : trackList[Number(choice)]?.layout });
  };
  button('lan-apply-settings').onclick = () => {
    if (!input('lan-laps').reportValidity() || !input('lan-magnet').reportValidity()) return;
    void send({ type: 'settings', settings: { laps: input('lan-laps').valueAsNumber,
      magnet: input('lan-magnet').valueAsNumber, autoRight: input('lan-auto-right').checked } });
  };

  return {
    show, client, setMode(value: 'create' | 'join') { mode = value; render(); },
    get lobby() { return lobby; },
    get race() { return race; },
  };
}
