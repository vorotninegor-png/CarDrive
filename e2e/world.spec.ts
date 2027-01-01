import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });

test('rebuilds scenery repeatedly in landscape and samples mobile frame time', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
  await page.getByRole('button', { name: 'Генерация трассы', exact: true }).tap();
  const generator = page.locator('#generate');
  await generator.getByText('Окружение', { exact: true }).tap();
  await page.locator('#world-quality').selectOption('high');
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  async function heap() {
    await session.send('HeapProfiler.collectGarbage');
    const metrics = await session.send('Performance.getMetrics');
    return metrics.metrics.find(metric => metric.name === 'JSHeapUsedSize')!.value;
  }
  async function apply(theme: string) {
    await page.locator('#world-theme').selectOption(theme);
    await page.locator('#apply-world').tap();
    await expect(page.locator('#generate-info')).toHaveText('Окружение обновлено.');
    await expect(page.locator('#scene canvas')).toHaveAttribute('data-landscape', 'ready');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  await apply('forest');
  await apply('circuit');
  const before = await heap();
  for (const theme of ['snow', 'coast', 'industrial', 'alpine', 'canyon', 'forest', 'conifer', 'desert', 'plains', 'tropical', 'circuit']) await apply(theme);
  const retained = (await heap()) - before;
  expect(retained).toBeLessThan(32 * 1024 * 1024);

  await generator.getByRole('button', { name: 'Играть', exact: true }).tap();
  await expect(page.locator('#race-map')).toBeVisible();
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const samples = await page.evaluate(() => new Promise<number[]>(resolve => {
    const times: number[] = [];
    let last = 0;
    function frame(time: number) {
      if (last) times.push(time - last);
      last = time;
      if (times.length >= 35) resolve(times);
      else requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }));
  expect(errors).toEqual([]);
  const median = samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
  console.log('Mobile Chromium emulation, 4x CPU slowdown, frame median:', median.toFixed(1), 'ms · heap delta:', (retained / 1048576).toFixed(1), 'MiB');
});
