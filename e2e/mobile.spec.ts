import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('holds and releases the pedals on a phone in portrait and landscape', async ({ page }) => {
  await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
  await page.getByRole('button', { name: /^Играть/ }).tap();
  const gas = page.getByRole('button', { name: 'Газ', exact: true });
  const brake = page.getByRole('button', { name: 'Тормоз', exact: true });
  const hud = page.locator('.drive-hud');
  const speed = page.locator('#speed');
  await expect(page.locator('#race-banner')).toContainText('Удерживайте');
  await page.locator('#pause').tap();
  await expect(page.locator('#pause-dialog')).toBeVisible();
  await page.locator('#resume').tap();
  await expect(page.locator('#pause-dialog')).not.toBeVisible();
  const map = page.locator('#race-map');
  await expect(map).toBeVisible();
  const route = page.locator('#race-map-route');
  await expect.poll(() => route.evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    return data.some((value, index) => index % 4 === 3 && value > 0);
  })).toBe(true);

  const cdp = await page.context().newCDPSession(page);
  async function press(pedal: typeof gas) {
    const rect = (await pedal.boundingBox())!;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }],
    });
    await expect(pedal).toHaveClass(/pressed/);
  }
  async function release(pedal: typeof gas, cancelled = false) {
    await cdp.send('Input.dispatchTouchEvent', { type: cancelled ? 'touchCancel' : 'touchEnd', touchPoints: [] });
    await expect(pedal).not.toHaveClass(/pressed/);
  }
  const portraitHud = (await hud.boundingBox())!;
  const portraitGas = (await gas.boundingBox())!;
  expect(portraitHud.y + portraitHud.height).toBeLessThan(portraitGas.y);
  await press(gas);
  await expect(speed).not.toHaveText('0');
  await release(gas, true);

  for (const viewport of [{ width: 844, height: 390 }, { width: 667, height: 300 }]) {
    await page.setViewportSize(viewport);
    const landscapeHud = (await hud.boundingBox())!;
    const left = (await brake.boundingBox())!;
    const right = (await gas.boundingBox())!;
    const timing = (await page.locator('.timing').boundingBox())!;
    const mapRect = (await map.boundingBox())!;
    expect(mapRect.x).toBeGreaterThanOrEqual(timing.x + timing.width);
    expect(mapRect.y + mapRect.height).toBeLessThan(landscapeHud.y);
    expect(left.width).toBeGreaterThanOrEqual(80);
    expect(right.height).toBeGreaterThanOrEqual(64);
    expect(left.x + left.width).toBeLessThan(landscapeHud.x);
    expect(right.x).toBeGreaterThan(landscapeHud.x + landscapeHud.width);
    expect(landscapeHud.height).toBeLessThan(105);
    expect(landscapeHud.y - timing.y - timing.height).toBeGreaterThan(viewport.height * .35);
    await expect(page.locator('#risk')).toBeVisible();
    await expect(page.locator('#hold-force')).toBeVisible();
  }
  await page.getByRole('button', { name: 'Мини-карта' }).tap();
  await expect(map).toBeHidden();
  await press(brake);
  await expect(speed).toHaveText('0');
  await release(brake);
  await page.locator('#camera').tap();
  await expect(page.locator('#camera')).toHaveText('Первое лицо');
  await page.locator('#pause').tap();
  await page.locator('#pause-home').tap();
  await expect(page.locator('#menu')).toBeVisible();
});
