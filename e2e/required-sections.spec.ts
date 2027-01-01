import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { generatorPalette } from '../src/track';

const cases = [
  { all: false, count: 400, seed: '123' },
  { all: true, count: 400, seed: '16418' },
  { all: true, count: 100, seed: '98765' },
];

for (const { all, count, seed } of cases) {
  test('keeps ' + (all ? 'all parts' : 'one chosen bend') + ' on an infield route of ' + count + ' pieces', async ({ page }, info) => {
    test.setTimeout(60_000);
    await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
    await page.getByRole('button', { name: 'Генерация трассы', exact: true }).click();
    const generation = page.locator('#generate');
    const parts = generation.locator('#generator-parts');
    if (all) await generation.locator('#all-parts').click();
    else await parts.getByLabel('Наклонный поворот 90°', { exact: true }).check();
    await expect(parts.locator('input:checked')).toHaveCount(all ? generatorPalette.length : 1);
    await page.locator('#piece-count').fill(String(count));
    await page.locator('#generator-lanes').selectOption('4');
    await page.locator('#difficulty').fill('10');
    await page.locator('#track-seed').fill(seed);
    await page.locator('#run-generation').click();
    await expect(page.locator('#generate-info')).toContainText('4 дор. · замкнута · задано ' + count, { timeout: 40000 });
    const present = await page.evaluate(() => {
      const [latest] = JSON.parse(localStorage.getItem('cardrive.rails.v2.history') ?? '[]');
      return (latest[3] as string[][]).map(piece => piece[0]);
    });
    expect(present).toEqual(expect.arrayContaining(all ? generatorPalette : ['bank90', 'bridge']));
    await page.screenshot({ path: info.outputPath(all ? 'all-parts.png' : 'one-part.png') });
    await generation.getByRole('button', { name: 'Играть', exact: true }).click();
    await page.keyboard.down('w');
    await expect.poll(async () => Number(await page.locator('#speed').textContent()), { timeout: 12000 }).toBeGreaterThan(10);
    await page.keyboard.up('w');
  });
}
