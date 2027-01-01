import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

const examples = [
  { seed: '98765', count: 100, density: 70, terrain: 'alpine' },
  { seed: '98765', count: 400, density: 70 },
  { seed: '123', count: 400, density: 100 },
  { seed: '16418', count: 400, density: 25 },
  { seed: '46219', count: 2500, density: 70 },
  { seed: '187', count: 2500, density: 100 },
];

for (const { seed, count, density, terrain } of examples) {
  test('previews and races the ' + count + '-piece infield circuit for seed ' + seed, async ({ page }, info) => {
    test.setTimeout(45_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
    await page.getByRole('button', { name: 'Генерация трассы', exact: true }).click();
    await page.locator('#piece-count').fill(String(count));
    await page.locator('#route-density').fill(String(density));
    await page.locator('#generator-lanes').selectOption('4');
    await page.locator('#difficulty').fill('10');
    await page.locator('#track-seed').fill(seed);
    if (terrain) {
      await page.locator('#generate').getByText('Окружение', { exact: true }).click();
      await page.locator('#world-theme').selectOption(terrain);
      await page.locator('#world-terrain').fill('85');
    }
    await page.locator('#run-generation').click();
    const status = page.locator('#generate-info');
    await expect(status).toContainText('сложность 10 · 4 дор. · замкнута · задано ' + count, { timeout: 28000 });
    const actual = Number((await status.innerText()).match(/^\d+/)?.[0]);
    expect(actual).toBeGreaterThanOrEqual(count);
    expect(actual).toBeLessThanOrEqual(count + 24);
    if (terrain) await expect(page.locator('#scene canvas')).toHaveAttribute('data-landscape', 'ready', { timeout: 15000 });
    await page.screenshot({ path: info.outputPath('infield-' + seed + '.png') });

    await page.locator('#generate').getByRole('button', { name: 'Играть', exact: true }).click();
    await page.keyboard.down('w');
    await expect(page.locator('#speed')).not.toHaveText('0', { timeout: 12000 });
    await page.keyboard.up('w');
    await expect(page.locator('#race-map')).toBeVisible();
    expect(errors).toEqual([]);
  });
}
