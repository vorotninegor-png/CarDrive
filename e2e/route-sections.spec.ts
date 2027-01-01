import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

test('changes section styles and density, cancels a route, and drives on the generated circuit', async ({ page }, info) => {
  test.setTimeout(50_000);
  await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
  await page.getByRole('button', { name: 'Генерация трассы', exact: true }).click();
  const status = page.locator('#generate-info');
  const styles = page.locator('#generator-styles input');
  await expect(page.locator('#generator-styles input:checked')).toHaveCount(5);
  await page.locator('#no-styles').click();
  await expect(page.locator('#generator-styles input:checked')).toHaveCount(0);
  await styles.first().check();
  await page.locator('#generator-styles input[value="technical"]').check();
  await page.locator('#route-stunts').fill('0');
  await page.locator('#route-density').fill('85');
  await page.locator('#piece-count').fill('400');
  await page.locator('#track-seed').fill('Горный гребень');
  await page.locator('#world-theme').evaluate((element: HTMLSelectElement) => { element.value = 'empty'; });
  await page.locator('#run-generation').click();
  await expect(status).toContainText('seed Горный гребень · Скоростная, Техническая');
  await expect(status).toContainText('замкнута');
  await expect(status).toContainText(/трасса \d+ × \d+ м · площадка 5040 м/);
  const result = await status.textContent();
  await page.screenshot({ path: info.outputPath('circuit-400.png') });

  await page.locator('#piece-count').fill('2500');
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('#run-generation')!.click();
    document.querySelector<HTMLButtonElement>('#cancel-generation')!.click();
  });
  await expect(status).toContainText('Построение отменено');
  await expect(page.locator('#generation-busy')).toBeHidden();
  await page.locator('#piece-count').fill('400');
  await page.locator('#run-generation').click();
  await expect(status).toHaveText(result!);
  await page.locator('#generate').getByRole('button', { name: 'Играть', exact: true }).click();
  await page.keyboard.down('w');
  await expect.poll(async () => Number(await page.locator('#speed').textContent()), { timeout: 12000 }).toBeGreaterThan(12);
  await page.keyboard.up('w');
  await page.keyboard.press('c');
  await expect(page.locator('#camera')).toHaveText('Первое лицо');
});
