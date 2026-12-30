
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  use: {
    viewport: { width: 1280, height: 720 },
    acceptDownloads: true,
    launchOptions: {
      executablePath: process.env.CARDRIVE_CHROMIUM,
      args: ['--enable-unsafe-swiftshader'],
    },
  },
});
