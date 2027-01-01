import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

const references = [
  { theme: 'alpine', seed: 'Альпийский перевал', road: '98765' },
  { theme: 'conifer', seed: 'Хвойное кольцо', road: '123' },
  { theme: 'canyon', seed: 'Красное плато', road: '16418' },
  { theme: 'snow', seed: 'Ледниковый перевал', road: '125' },
  { theme: 'coast', seed: 'Мыс и бухты', road: '46219' },
];

for (const biome of references) test('checks the ' + biome.theme + ' route from air and both racing cameras', async ({ page }, info) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
  await page.getByRole('button', { name: 'Генерация трассы', exact: true }).click();
  const generator = page.locator('#generate');
  await generator.getByText('Окружение', { exact: true }).click();
  await page.locator('#world-theme').selectOption(biome.theme);
  await page.locator('#world-quality').selectOption('high');
  await page.locator('#world-terrain').fill('94');
  await page.locator('#world-density').fill('80');
  await page.locator('#world-foliage').fill('92');
  await page.locator('#world-seed').fill(biome.seed);
  await page.locator('#piece-count').fill('400');
  await page.locator('#difficulty').fill('8');
  await page.locator('#generator-lanes').selectOption('4');
  await page.locator('#track-seed').fill(biome.road);
  await page.locator('#no-styles').click();
  await page.locator('#generator-styles input[value="speed"]').check();
  await page.locator('#run-generation').click();
  await expect(page.locator('#generate-info')).toContainText('4 дор. · замкнута', { timeout: 35000 });
  await expect(page.locator('#scene canvas')).toHaveAttribute('data-landscape', 'ready', { timeout: 18000 });
  // Let the first batches of scenery stream in before taking the aerial reference.
  await page.evaluate(() => new Promise<void>(resolve => {
    let count = 0;
    function frame() { if (++count < 85) requestAnimationFrame(frame); else resolve(); }
    requestAnimationFrame(frame);
  }));
  await page.screenshot({ path: info.outputPath(biome.theme + '-aerial.png') });

  await generator.getByRole('button', { name: 'Играть', exact: true }).click();
  await expect(page.locator('#scene canvas')).toHaveAttribute('data-landscape', 'ready', { timeout: 18000 });
  await page.keyboard.down('w');
  await expect.poll(async () => Number(await page.locator('#speed').textContent()), { timeout: 13000 }).toBeGreaterThan(18);
  await page.keyboard.up('w');
  await page.getByRole('button', { name: 'Мини-карта' }).click();
  await page.screenshot({ path: info.outputPath(biome.theme + '-chase.png') });
  await page.locator('#camera').click();
  await expect(page.locator('#camera')).toHaveText('Первое лицо');
  await page.screenshot({ path: info.outputPath(biome.theme + '-cockpit.png') });
  expect(errors).toEqual([]);
});
