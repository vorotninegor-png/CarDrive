import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

for (const players of [2, 3, 4]) test('offline split screen for ' + players + ' players', async ({ page, context }, info) => {
  await context.setOffline(true);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
  await page.getByRole('button', { name: 'На одном устройстве', exact: true }).first().click();
  await page.locator('#local-players').selectOption(String(players));
  await page.locator('#local-lanes').selectOption('4');
  await page.locator('#local-count').fill(players === 4 ? '2500' : '12');
  await page.locator('#local-level').fill('1');
  if (players !== 4) await page.locator('#local-bots').selectOption(String(4 - players));
  await page.locator('#local-cameras select').nth(1).selectOption('first');
  if (players > 2) await page.locator('#local-cameras select').nth(2).selectOption('front');
  if (players > 3) await page.locator('#local-cameras select').nth(3).selectOption('cinematic');
  const gas = ['w', 'ArrowUp', 'i', 't'].slice(0, players);

  if (players === 4) {
    await page.locator('#local-setup').getByText('Окружение', { exact: true }).click();
    await page.locator('#local-theme').selectOption('alpine');
    await page.locator('#local-world-quality').selectOption('medium');
    await page.locator('#local-check summary').click();
    await page.getByRole('button', { name: 'Проверить сочетание' }).click();
    for (const key of gas) await page.keyboard.down(key);
    await expect(page.locator('#local-key-note')).toContainText('зарегистрированы одновременно');
    for (const key of gas) await page.keyboard.up(key);
    await page.locator('#local-check summary').click();
    await page.locator('#local-rgb summary').click();
    await page.locator('#local-rgb-enable').check();
    await expect(page.locator('#local-rgb-status')).toContainText('локальный лаунчер');
  }

  await page.getByRole('button', { name: 'Начать локальный заезд' }).click();
  const panes = page.locator('.local-pane');
  await expect(panes).toHaveCount(players, { timeout: 35000 });
  await expect(page.locator('#scene canvas')).toHaveCount(1);
  await expect(page.locator('#scene canvas')).toHaveAttribute('data-landscape', 'ready');
  const boxes = await Promise.all((await panes.all()).map(pane => pane.boundingBox()));
  expect(boxes[0]!.x).toBeLessThan(boxes[1]!.x);
  expect(boxes[0]!.y).toBe(boxes[1]!.y);
  if (players === 3) {
    expect(boxes[2]!.y).toBeLessThan(boxes[0]!.y);
    expect(boxes[2]!.width).toBe(2 * boxes[0]!.width);
  }
  if (players === 4) {
    expect(boxes[3]!.x).toBeLessThan(boxes[2]!.x);
    expect(boxes[3]!.y).toBeLessThan(boxes[1]!.y);
  }
  await expect(panes.first().locator('.local-map canvas').first()).toBeVisible();
  for (const key of gas) await page.keyboard.down(key);
  await expect.poll(async () => (await panes.locator('.local-speed').allTextContents()).every(speed => +speed >= 5)).toBe(true);
  if (players === 2) {
    await page.locator('#pause').click();
    const before = await panes.allTextContents();
    for (const key of gas) await page.keyboard.up(key);
    await page.waitForTimeout(500);
    expect(await panes.allTextContents()).toEqual(before);
    await page.keyboard.press('Escape');
    for (const key of gas) await page.keyboard.down(key);
  }
  await page.keyboard.down('s');
  await expect.poll(async () => {
    const speed = (await panes.locator('.local-speed').allTextContents()).map(Number);
    return speed[0] + 5 < speed[1];
  }).toBe(true);
  if (players === 4) {
    await page.screenshot({ path: info.outputPath('split-four.png') });
    const times = await page.evaluate(() => new Promise<number[]>(resolve => {
      let last = 0;
      const samples: number[] = [];
      function sample(now: number) {
        if (last) samples.push(now - last);
        last = now;
        if (samples.length < 26) requestAnimationFrame(sample);
        else resolve(samples);
      }
      requestAnimationFrame(sample);
    }));
    times.sort((a, b) => a - b);
    console.log('Split screen 2500 pieces, median frame:', times[13].toFixed(1), 'ms');
  }
  await page.keyboard.up('s');
  for (const key of gas) await page.keyboard.up(key);
  await page.keyboard.press('Escape');
  await page.locator('#pause-home').click();
  await expect(page.locator('#menu')).toBeVisible();
  expect(errors).toEqual([]);
});
