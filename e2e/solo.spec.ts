import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

test('finishes a two-lane solo race against a bot with the mini-map enabled', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
  await page.locator('#bot-difficulty').selectOption('easy');
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.locator('#rival-count').selectOption('1');
  await page.locator('#quality').selectOption('fast');
  await page.locator('#resolution').selectOption('0.75');
  await page.locator('#home').click();
  await page.getByRole('button', { name: 'Генерация трассы', exact: true }).click();
  await page.locator('#piece-count').fill('8');
  await page.locator('#generator-lanes').selectOption('2');
  await page.locator('#difficulty').focus();
  await page.keyboard.press('Home');
  await page.locator('#run-generation').click();
  await expect(page.locator('#generate-info')).toContainText('8 элементов');
  await page.locator('#generate').getByRole('button', { name: 'Играть', exact: true }).click();
  await expect(page.locator('#race-map')).toBeVisible();
  await expect(page.locator('#laps')).toHaveText('1 / 2');
  const firstLane = await page.locator('#lane').textContent();
  await page.keyboard.down('w');
  await expect(page.locator('#race-banner')).toHaveText('Красный');
  await expect(page.locator('#speed')).toHaveText('0');
  await expect(page.locator('#race-banner')).toHaveText('Жёлтый');
  await expect(page.locator('#speed')).toHaveText('0');
  await page.keyboard.up('w');
  await page.evaluate(() => {
    const send = (type: 'keydown' | 'keyup', code: string) =>
      window.dispatchEvent(new KeyboardEvent(type, { code, cancelable: true }));
    const speed = document.getElementById('speed')!;
    const tick = window.setInterval(() => {
      const value = Number(speed.textContent);
      send(value < 57 ? 'keydown' : 'keyup', 'KeyW');
      send(value > 59 ? 'keydown' : 'keyup', 'KeyS');
      if (document.getElementById('race-banner')!.textContent?.match(/Финиш|Победа/)) window.clearInterval(tick);
    }, 35);
  });
  await page.keyboard.press('c');
  await expect(page.locator('#camera')).toHaveText('Первое лицо');
  await expect(page.locator('#laps')).toHaveText('2 / 2', { timeout: 85_000 });
  await page.keyboard.press('c');
  await page.keyboard.press('c');
  await expect(page.locator('#camera')).toHaveText('Камера сзади');
  await expect(page.locator('#lane')).not.toHaveText(firstLane ?? '');
  await expect(page.locator('#race-banner')).toHaveText(/Победа!|Финиш · место/, { timeout: 85_000 });
  await expect(page.locator('#position')).toHaveText(/[12] \/ 2/);
  await expect(page.locator('#solo-results li')).toHaveCount(2);
  await expect(page.locator('#solo-results [data-player]')).toContainText('Игрок');
});
