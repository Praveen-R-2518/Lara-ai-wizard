import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { expect, test } from './fixtures.js';

test('registers and connects an unannotated website using the SDK snippet', async ({ baseURL, context, page }) => {
  const backend = new URL(baseURL);
  let snippet = '';
  const host = createServer((incoming, response) => {
    if (/^\/(sdk|api)\//.test(incoming.url)) {
      const upstream = request(new URL(incoming.url, backend), {
        method: incoming.method,
        headers: { ...incoming.headers, host: backend.host }
      }, result => {
        response.writeHead(result.statusCode, result.headers);
        result.pipe(response);
      });
      upstream.on('error', () => response.writeHead(502).end());
      incoming.pipe(upstream);
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html><body><main><h1>Sample local website</h1></main>${snippet}</body></html>`);
  });
  host.listen(0, '127.0.0.1');
  await once(host, 'listening');
  const hostUrl = `http://127.0.0.1:${host.address().port}/app/`;
  try {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: backend.origin });
    await page.goto('/#applications');
    await page.getByRole('button', { name: 'Register application' }).click();
    const registration = page.getByRole('dialog');
    await registration.getByLabel('Application name').fill('Sample local website');
    await registration.getByLabel('Base URL').fill(hostUrl);
    const registered = page.waitForResponse(result => result.url().endsWith('/api/applications') && result.status() === 201);
    await registration.getByRole('button', { name: 'Register application' }).click();
    const { id } = await (await registered).json();
    await expect(page).toHaveURL(new RegExp(`#applications/${id}/details$`));
    const install = page.getByRole('region', { name: 'Install LARA' });
    await expect(install).toBeFocused();
    await expect(install.getByText('Awaiting connection')).toBeVisible();
    const snippetField = install.getByRole('textbox', { name: 'SDK install snippet' });
    await expect(snippetField).toBeVisible();
    snippet = await snippetField.inputValue();
    expect(snippet).toContain(`app: "${id}"`);
    await install.getByRole('button', { name: 'Copy SDK snippet' }).click();
    await expect(install.getByText('SDK snippet copied.')).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.replaceAll('\r\n', '\n')).toBe(snippet);

    const refresh = install.getByRole('button', { name: 'Refresh connection check' });
    await refresh.click();
    await expect(install.getByText('No check-in yet.', { exact: false })).toBeVisible();
    const opening = page.waitForEvent('popup');
    await install.getByRole('link', { name: 'Open registered website' }).click();
    const external = await opening;
    await expect(external.getByRole('button', { name: 'Ask LARA', exact: true })).toBeVisible();
    await expect.poll(async () => {
      const result = await page.request.get(`/api/application?app=${id}`);
      return (await result.json()).app.setup.sdk_checked;
    }).toBeTruthy();
    await external.close();
    await refresh.click();
    await expect(install.getByText('Widget connected')).toBeVisible();
    await expect(page.locator('[aria-current="step"]')).toContainText('Analyze source');
  } finally {
    const closed = new Promise(resolve => host.close(resolve));
    host.closeAllConnections();
    await closed;
  }
});
