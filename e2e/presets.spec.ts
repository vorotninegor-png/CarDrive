import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

test('loads the fixed circuits and starts a race on an elevated mountain route', async ({ page }, info) => {
  await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
  await page.getByRole('button', { name: 'Готовые трассы', exact: true }).click();
  await expect(page.locator('#preset-list button')).toHaveCount(10);
  await page.getByRole('button', { name: /Перевал Эдельвейс/ }).click();
  await expect(page.locator('#editor')).toBeVisible();
  await expect(page.locator('#editor-info')).toContainText('замкнутый маршрут');
  await expect(page.locator('#scene canvas')).toHaveAttribute('data-landscape', 'ready', { timeout: 18000 });
  await page.screenshot({ path: info.outputPath('mountain-preset.png') });
  await page.locator('#editor').getByRole('button', { name: 'Играть', exact: true }).click();
  await expect(page.locator('#camera')).toHaveText('Камера сзади');
  await page.keyboard.down('w');
  await expect(page.locator('#speed')).not.toHaveText('0', { timeout: 10000 });
  await page.keyboard.press('c');
  await expect(page.locator('#camera')).toHaveText('Первое лицо');
  await page.keyboard.up('w');
});
