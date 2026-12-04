import { test as base } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const serverPath = fileURLToPath(new URL('../../../packages/guidance-backend/api/server.mjs', import.meta.url));

export const test = base.extend({
  baseURL: async ({}, use) => {
    const server = spawn(process.execPath, [serverPath], {
      env: { ...process.env, PORT: '0', LARA_DB: ':memory:' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const closed = new Promise(resolve => server.once('close', resolve));
    const lines = createInterface({ input: server.stdout });
    let diagnostics = '';
    server.stderr.setEncoding('utf8').on('data', chunk => { diagnostics += chunk; });
    try {
      const address = await Promise.race([
        once(lines, 'line', { signal: AbortSignal.timeout(10_000) }).then(([line]) => {
          const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
          if (!url) throw new Error(`Missing server address in output: ${line}`);
          return url;
        }),
        once(server, 'exit').then(([code]) => {
          throw new Error(`LARA exited during startup (${code}): ${diagnostics}`);
        })
      ]);
      await use(address);
    } finally {
      lines.close();
      server.kill();
      await closed;
    }
  }
});

export { expect } from '@playwright/test';
