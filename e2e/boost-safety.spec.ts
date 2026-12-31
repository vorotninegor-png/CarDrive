import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { stockPiece } from '../src/stock';

test('rejects an unsafe boost on an imported closed circuit', async ({ page }) => {
  await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
  await page.getByRole('button', { name: 'Сохранённые трассы', exact: true }).click();
  const turn = stockPiece('flat90');
  const straight = stockPiece('straight');
  const track = { format: 'cardrive-track-1', name: 'Ускоритель перед виражом', lanes: 1,
    pieces: [stockPiece('boost'), turn, straight, turn, straight, turn, straight, turn] };
  await page.locator('#file').setInputFiles({
    name: 'boost.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(track)),
  });
  const editor = page.locator('#editor');
  await expect(editor).toBeVisible();
  await expect(page.locator('#editor-info')).toContainText('Ускоритель № 1 расположен перед опасным участком');
  await expect(editor.getByRole('button', { name: 'Играть', exact: true })).toBeDisabled();
});
