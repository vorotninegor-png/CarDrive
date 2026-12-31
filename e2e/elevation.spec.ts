import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

test('adds closing sections beyond the minimum and shows an elevated deck in the editor', async ({ page }, info) => {
  await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
  await page.getByRole('button', { name: 'Генерация трассы', exact: true }).click();
  await page.locator('#piece-count').fill('8');
  await page.locator('#generator-lanes').selectOption('4');
  await page.locator('#generator-parts').getByLabel('Прямая на верхнем уровне').check();
  await page.locator('#run-generation').click();
  await expect(page.locator('#generate-info')).toContainText(/замкнута · задано 8 · для замыкания \+[1-9]/);
  await page.locator('#generate').getByRole('button', { name: 'Редактировать', exact: true }).click();
  await expect(page.locator('#editor')).toBeVisible();
  await expect(page.locator('#editor').getByRole('listbox')).toContainText('Прямая на верхнем уровне');
  await expect(page.locator('#editor').getByRole('listbox')).toContainText('Переход между уровнями');
  await page.screenshot({ path: info.outputPath('elevated-track.png') });
});
