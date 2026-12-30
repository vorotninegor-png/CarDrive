import type { Layout } from '../track';
import { LanClient } from './client';
import { LanPlayback } from './playback';
import type { Command, Lobby, RaceFrame, ServerInfo } from './protocol';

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
  let info: ServerInfo | null = null;
  let playback = new LanPlayback();
  let track: { layout: Layout; revision: number } | null = null;
  let trackPromise: Promise<void> | null = null;
  let seenEpoch = -1;
  let trackList: ReturnType<typeof options.tracks> = [];
  let previousSettings = '';
  let joining = false;
  const status = (message: string) => { node('multiplayer-info').textContent = message; };

  const client = new LanClient(event => {
    if (event.type === 'closed') {
      lobby = null;
      race = null;
      track = null;
      seenEpoch = -1;
      playback = new LanPlayback();
      options.end();
      status('Соединение с комнатой закрыто.');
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
    node('lan-enter').hidden = !!lobby;
    node('lan-room').hidden = !lobby;
    input('lan-player').disabled = !!client.session;
    button('lan-create').hidden = !info?.canCreate || !!client.session || info.room;
    button('lan-connect').disabled = joining || !!client.session;
    node('lan-remote').hidden = !!info;
    node('lan-player-label').hidden = !info;
    button('lan-connect').textContent = info ? 'Подключиться к комнате' : 'Открыть адрес хоста';
    if (!lobby) return;

    node('lan-track-name').textContent = lobby.track.name + ' · ' + lobby.track.lanes + ' дор. · ' + lobby.settings.laps + ' круг.';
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
    node('lan-share').hidden = !host || !info?.addresses.length;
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

  async function show() {
    trackList = options.tracks();
    select('lan-track-choice').replaceChildren(new Option('Клубная трасса', ''),
      ...trackList.map((item, index) => new Option(item.name, String(index))));
    info = await client.info();
    select('lan-share-address').replaceChildren(...(info?.addresses ?? []).map(address => new Option(address, address)));
    if (info) {
      if (client.session) {
        client.connect();
        status(client.online ? 'Подключено к хосту.' : 'Восстановление соединения…');
      } else status(info.room ? 'Комната доступна.' : 'Хост должен создать комнату.');
    } else status('Откройте в браузере локальный адрес хоста или запустите CarDrive-LAN на компьютере.');
    render();
  }

  function goToHost() {
    const address = input('lan-address').value.trim();
    if (!address) throw new Error('Введите локальный адрес хоста.');
    const url = new URL(address.includes('://') ? address : 'http://' + address);
    if (url.protocol !== 'http:' || url.username || url.password) throw new Error('Укажите адрес вида http://192.168.1.10:5179.');
    if (!address.includes('://') && !url.port) url.port = '5179';
    location.assign(url.origin + '/?lan');
  }

  async function enter(create: boolean) {
    if (joining || client.session) return;
    joining = true;
    try {
      if (!info) goToHost();
      else {
        const name = input('lan-player').value.trim();
        await client.join(name, create);
        status('Подключение…');
      }
    } catch (error) {
      status((error as Error).message);
    } finally { joining = false; render(); }
  }

  async function openRace() {
    if (!lobby || lobby.phase === 'lobby' || !client.session) return;
    if (trackPromise) return trackPromise;
    const { epoch, track: { revision } } = lobby;
    const token = client.session.token;
    status('Загрузка трассы…');
    trackPromise = (async () => {
      try {
        const layout = track?.revision === revision ? track.layout : await client.track();
        if (client.session?.token !== token || lobby?.epoch !== epoch || lobby.phase === 'lobby' || !options.isLobby()) return;
        track = { layout, revision };
        options.launch(layout, playback);
        status('Трасса получена.');
      } catch (error) {
        status((error as Error).message);
      }
    })();
    await trackPromise;
    trackPromise = null;
  }

  async function send(command: Command) {
    try { await client.command(command); status('Подключено к хосту.'); }
    catch (error) { status((error as Error).message); }
  }

  button('lan-connect').onclick = () => void enter(false);
  button('lan-create').onclick = () => void enter(true);
  button('lan-ready').onclick = () => {
    const p = lobby?.members.find(member => member.id === client.session?.player);
    if (p) void send({ type: 'ready', ready: !p.ready });
  };
  button('lan-start').onclick = () => void send({ type: 'start' });
  button('lan-stop').onclick = () => void send({ type: 'stop' });
  button('lan-watch').onclick = () => void openRace();
  button('lan-leave').onclick = async () => {
    try { await client.leave(); await show(); }
    catch (error) { status((error as Error).message); }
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
    show, client,
    get lobby() { return lobby; },
    get race() { return race; },
  };
}
