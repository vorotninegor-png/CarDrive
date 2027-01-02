import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { stockPiece } from '../src/stock';

test('switches all racing cameras and pauses a stunt with Escape', async ({ page }, info) => {
  await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
  await page.getByRole('button', { name: 'Сохранённые трассы', exact: true }).click();
  const corner = stockPiece('flat90');
  const straight = stockPiece('long');
  const track = { format: 'cardrive-track-1', name: 'Разрыв трассы', lanes: 1,
    pieces: [straight, stockPiece('swapJump'), straight, corner, straight, corner, straight, straight, stockPiece('swapJump'), corner, straight, corner] };
  await page.locator('#file').setInputFiles({
    name: 'jump.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(track)),
  });
  const editor = page.locator('#editor');
  await editor.getByRole('button', { name: 'Играть', exact: true }).click();
  await expect(page.locator('#camera')).toHaveText('Камера сзади');
  await expect(page.locator('#home')).not.toBeVisible();
  await expect(page.locator('#back')).not.toBeVisible();
  await page.keyboard.press('c');
  await expect(page.locator('#camera')).toHaveText('Первое лицо');
  await page.waitForTimeout(1600);
  await page.screenshot({ path: info.outputPath('cockpit.png') });
  await page.keyboard.press('c');
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath('camera-transition.png') });
  await expect(page.locator('#camera')).toHaveText('Камера спереди');
  await page.keyboard.press('c');
  await expect(page.locator('#camera')).toHaveText('Кинематографическая камера');
  await page.keyboard.press('p');
  await expect(page.locator('#pause-dialog')).not.toBeVisible();
  await page.keyboard.down('w');
  await expect(page.locator('#race-banner')).toHaveText('Красный');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-dialog')).toBeVisible();
  await page.keyboard.up('w');
  await page.waitForTimeout(1800);
  await expect(page.locator('#race-banner')).toHaveText('Красный');
  await page.keyboard.press('Escape');
  await page.keyboard.down('w');
  await expect(page.locator('#danger')).toHaveText('Полёт', { timeout: 27000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-dialog')).toBeVisible();
  const frozen = await page.locator('#speed,#race-time,#lap-time,#lane,#danger').allTextContents();
  await page.keyboard.up('w');
  await page.keyboard.press('r');
  await page.waitForTimeout(1100);
  expect(await page.locator('#speed,#race-time,#lap-time,#lane,#danger').allTextContents()).toEqual(frozen);
  await page.locator('#resume').click();
  await page.screenshot({ path: info.outputPath('flight.png') });
  await expect(page.locator('#danger')).toContainText('Безопасно');
  await expect(page.locator('#speed')).not.toHaveText('0');
  await page.keyboard.up('w');
  await page.keyboard.press('Escape');
  await page.locator('#pause-home').click();
  await expect(page.locator('#menu')).toBeVisible();
});
