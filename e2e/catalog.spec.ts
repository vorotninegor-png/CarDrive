import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

test('renders the default circuit and checks the 3D editor for the complete catalog', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(pathToFileURL(resolve('CarDrive.html')).href);
  await expect(page.locator('#course-tag')).toContainText('120 эл.');
  await expect(page.locator('#scene canvas')).toBeVisible();
  await page.screenshot({ path: info.outputPath('circuit.png') });
  await page.getByRole('button', { name: 'Конструктор трассы', exact: true }).click();
  const editor = page.locator('#editor');
  const modules = await editor.locator('#palette button').evaluateAll(buttons => buttons.map(button =>
    (button as HTMLButtonElement).dataset.piece!));
  expect(modules).toHaveLength(47);
  for (const kind of modules) {
    await editor.getByRole('button', { name: 'Новая трасса' }).click();
    await page.locator('#editor-lanes').selectOption('4');
    if (kind === 'shuffle') await editor.locator('[data-piece="start"]').click();
    await editor.locator('[data-piece="' + kind + '"]').click();
    await expect(editor.getByRole('listbox').locator('option')).toHaveCount(kind === 'shuffle' ? 2 : 1);
    await expect(editor.getByRole('listbox').locator('option').last()).not.toHaveText(/^⚠/);
    await editor.getByRole('button', { name: 'Общий обзор' }).click();
    if (['flat180', 'bank180', 'wovenLoop', 'mergeTaper', 'mergeTaperTurn', 'doubleLoopExit', 'swapJump', 'verticalHairpin'].includes(kind)) {
      await page.screenshot({ path: info.outputPath(kind + '.png') });
    }
  }
  expect(errors).toEqual([]);
});
