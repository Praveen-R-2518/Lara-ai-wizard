import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  use: {
    ...devices['Desktop Chrome'],
    channel: 'chromium',
    trace: 'retain-on-failure'
  }
});
