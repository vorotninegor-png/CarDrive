import { keyboardLights, type LightOptions, type LightState, type RgbPhase } from './rgb-effects';

export function rgbClient(status: HTMLElement, preview: HTMLElement) {
  const token = document.querySelector<HTMLMetaElement>('meta[name=cardrive-rgb]')?.content;
  const effect = keyboardLights();
  let connected = false, inFlight = false, generation = 0;
  let target: { count: number; phase: RgbPhase; cars: readonly LightState[] } | undefined;
  let previewUntil = 0;
  let options: LightOptions = { brightness: .7, smooth: true, flash: true };
  const defaults = 'RGB доступно через локальный лаунчер CarDrive-RGB и OpenRGB.';
  status.textContent = token ? 'Проверьте совместимость клавиатуры.' : defaults;
  const keys = Array.from(preview.querySelectorAll<HTMLElement>('kbd'));
  const call = async (payload: object, keepalive = false) => {
    if (!token) throw new Error(defaults);
    const response = await fetch('/rgb', { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CarDrive-RGB': token },
      body: JSON.stringify(payload), keepalive, signal: keepalive ? undefined : AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error('Связь с RGB Bridge прервана.');
    const data = await response.json() as { ok: boolean; message: string };
    if (!data.ok) throw new Error(data.message);
    return data.message;
  };
  function release() {
    const wasConnected = connected || inFlight;
    connected = false;
    generation++;
    if (token && wasConnected) void call({ action: 'restore' }, true).catch(() => {});
  }
  function fail(error: unknown) {
    release();
    status.textContent = error instanceof Error ? error.message : 'Подсветка недоступна.';
  }
  setInterval(() => {
    const now = performance.now();
    if (document.hidden || !target) return;
    const testing = now < previewUntil;
    const pixels = effect(testing ? 4 : target.count, testing ? 'setup' : target.phase, testing ? [] : target.cars, now / 1000, options);
    pixels.forEach((pixel, i) => keys[i]?.style.setProperty('--key-light', 'rgb(' + pixel.join(',') + ')'));
    if (!connected || inFlight) return;
    const id = generation;
    inFlight = true;
    void call({ action: 'frame', pixels }).catch(error => { if (generation === id) fail(error); })
      .finally(() => { inFlight = false; });
  }, 55);
  window.addEventListener('pagehide', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  return {
    feed(count: number, phase: RgbPhase, cars: readonly LightState[] = []) { target = { count, phase, cars }; },
    set(next: LightOptions) { options = next; },
    async check(enable: boolean) {
      const id = ++generation;
      status.textContent = 'Проверка подключения…';
      try {
        const label = await call({ action: enable ? 'connect' : 'status' });
        if (generation !== id) {
          if (enable && !connected) void call({ action: 'restore' }, true).catch(() => {});
          return;
        }
        connected = enable;
        status.textContent = label;
      } catch (error) { if (generation === id) fail(error); }
    },
    test() { previewUntil = performance.now() + 2100; },
    stop() { release(); target = undefined; },
    restore() { release(); status.textContent = token ? 'Подсветка возвращена OpenRGB.' : defaults; },
  };
}
