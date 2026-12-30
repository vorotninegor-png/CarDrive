import { spawn } from 'node:child_process';
import { copyFile, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, test } from '@playwright/test';

test('hosts four local players and resumes the same race after losing Wi-Fi', async ({ browser }) => {
  test.setTimeout(85_000);
  const parent = await realpath(tmpdir());
  const directory = await mkdtemp(join(parent, 'cardrive-lan-test-'));
  await Promise.all(['CarDrive-LAN.mjs', 'CarDrive.html'].map(file => copyFile(resolve(file), join(directory, file))));
  const server = spawn(process.execPath, ['CarDrive-LAN.mjs', '--port', '0'], { cwd: directory, windowsHide: true, env: { ...process.env, FORCE_COLOR: undefined } });
  const errors: string[] = [];
  server.stderr.on('data', data => errors.push(String(data)));
  const contexts: Awaited<ReturnType<typeof browser.newContext>>[] = [];

  try {
    const localUrl = await new Promise<string>((resolve, reject) => {
      const lines = createInterface({ input: server.stdout });
      server.once('error', reject);
      server.once('exit', code => reject(new Error('Host exited: ' + code + ' ' + errors.join(''))));
      lines.on('line', line => { if (line.startsWith('CARDRIVE_URL=')) resolve(line.slice(13)); });
    });
    const info = await fetch(new URL('/lan/info', localUrl)).then(r => r.json());
    const participantUrl = info.addresses[0] ?? localUrl;
    const hosts = new Set([new URL(localUrl).origin, new URL(participantUrl).origin]);
    const pages = [];
    for (let i = 0; i < 4; i++) {
      const context = await browser.newContext(i >= 2 ? { viewport: { width: 667, height: 300 }, isMobile: true, hasTouch: true } : {});
      contexts.push(context);
      await context.route('**/*', route => hosts.has(new URL(route.request().url()).origin) ? route.continue() : route.abort());
      pages.push(await context.newPage());
    }
    await pages[0].goto(localUrl);
    await pages[0].locator('#lan-player').fill('Хост');
    await pages[0].getByRole('button', { name: 'Создать комнату' }).click();
    await expect(pages[0].locator('#lan-members')).toContainText('Хост');
    for (let i = 1; i < 4; i++) {
      await pages[i].goto(participantUrl);
      await pages[i].locator('#lan-player').fill('Участник ' + i);
      await pages[i].getByRole('button', { name: 'Подключиться к комнате' }).click();
      await expect(pages[i].locator('#lan-members')).toContainText('Участник ' + i);
    }
    await expect(pages[0].locator('#lan-members li')).toHaveCount(4);
    await pages[0].locator('#lan-laps').fill('2');
    await pages[0].locator('#lan-magnet').fill('100');
    await pages[0].getByRole('button', { name: 'Применить настройки' }).click();
    for (const page of pages) await page.getByRole('button', { name: 'Готов', exact: true }).click();
    await pages[0].getByRole('button', { name: 'Запустить гонку' }).click();
    for (const [i, page] of pages.entries()) {
      await expect(page.locator('#race')).toBeVisible();
      await expect(page.locator('#lane')).toHaveText('ABCD'[i]);
      await expect(page.locator('#laps')).toHaveText('1 / 2');
      await expect(page.locator('#race-magnet')).toHaveText('100%');
    }
    await expect(pages[0].locator('#race-banner')).toBeHidden({ timeout: 10000 });
    const mobile = pages[3];
    expect(await mobile.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    const cdp = await contexts[3].newCDPSession(mobile);
    const gas = (await mobile.locator('#gas').boundingBox())!;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: gas.x + gas.width / 2, y: gas.y + gas.height / 2 }],
    });
    await expect(mobile.locator('#speed')).not.toHaveText('0');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await pages[0].getByRole('button', { name: 'В комнату' }).click();
    await contexts[3].setOffline(true);
    await expect(mobile.locator('#race-banner')).toContainText('Переподключение');
    await expect(pages[0].locator('#lan-members')).toContainText('Нет связи');
    await contexts[3].setOffline(false);
    await expect(pages[0].locator('#lan-members')).not.toContainText('Нет связи', { timeout: 15000 });
    await mobile.reload();
    await expect(mobile.locator('#race')).toBeVisible({ timeout: 15000 });
    await expect(mobile.locator('#lane')).toHaveText('D');
    await expect(mobile.locator('#race-time')).not.toHaveText('0:00.000');
    await pages[0].getByRole('button', { name: 'Завершить заезд' }).click();
    await expect(mobile.locator('#multiplayer')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    if (server.exitCode === null && server.signalCode === null) {
      const stopped = new Promise(resolve => server.once('exit', resolve));
      server.kill();
      await stopped;
    }
    const target = await realpath(directory);
    if (dirname(target) === parent && basename(target).startsWith('cardrive-lan-test-')) await rm(target, { recursive: true });
  }
});
