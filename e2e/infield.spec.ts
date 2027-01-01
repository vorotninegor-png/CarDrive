import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

for (const seed of ['98765', '123', '16418']) {
  test('previews and races the 400-piece infield circuit for seed ' + seed, async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
    await page.getByRole('button', { name: 'Генерация трассы', exact: true }).click();
    await page.locator('#piece-count').fill('400');
    await page.locator('#generator-lanes').selectOption('4');
    await page.locator('#difficulty').fill('10');
    await page.locator('#track-seed').fill(seed);
    await page.locator('#run-generation').click();
    await expect(page.locator('#generate-info')).toContainText('400 элементов · сложность 10 · 4 дор. · замкнута');
    await page.screenshot({ path: info.outputPath('infield-' + seed + '.png') });

    await page.locator('#generate').getByRole('button', { name: 'Играть', exact: true }).click();
    await page.keyboard.down('w');
    await expect(page.locator('#speed')).not.toHaveText('0', { timeout: 12000 });
    await page.keyboard.up('w');
    await expect(page.locator('#race-map')).toBeVisible();
    expect(errors).toEqual([]);
  });
}
