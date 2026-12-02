import { expect, test } from './fixtures.js';

const highlight = /\blara-target\b/;

async function startWalkthrough(page, question) {
  const assistant = page.getByRole('complementary', { name: 'Lara assistant' });
  await assistant.getByRole('button', { name: 'Ask LARA', exact: true }).click();
  await assistant.getByRole('textbox', { name: 'Message LARA' }).fill(question);
  await assistant.getByRole('button', { name: 'Send message' }).click();
  await assistant.getByRole('button', { name: 'Start walkthrough' }).click();
  return assistant;
}

async function expectStep(assistant, current, total, title, target) {
  await expect(assistant.locator('.lara-progress')).toHaveText(`Step ${current} of ${total} · ${title}`);
  await expect(target).toBeVisible();
  await expect(target).toHaveClass(highlight);
}

async function expectPauseAndResume(assistant, current, total, title, target) {
  await assistant.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(assistant.getByText(/Your guide is paused/)).toBeVisible();
  await expect(assistant.locator('.lara-progress')).toHaveText(`Step ${current} of ${total} · ${title}`);
  await expect(target).not.toHaveClass(highlight);
  await assistant.getByRole('button', { name: 'Resume', exact: true }).click();
  await expectStep(assistant, current, total, title, target);
}

async function expectHostGatedCompletion(page, assistant, appId, total, title, submit, hostMessage) {
  // Hold the real host event so the test can check the guide after form submission.
  await page.evaluate(() => {
    document.addEventListener('lara:success', event => {
      event.stopImmediatePropagation();
      document.addEventListener('test:release-lara-success', () => {
        document.dispatchEvent(event);
      }, { once: true });
    }, { capture: true, once: true });
  });

  await submit.click();
  await expect(page.locator('#host').getByRole('status')).toHaveText(hostMessage);
  await expectStep(assistant, total, total, title, submit);
  await expect(assistant.getByText(/Done! You completed/)).toHaveCount(0);
  const app = await page.request.get(`/api/application?app=${appId}`);
  expect(app.ok()).toBeTruthy();
  expect((await app.json()).sessions).toEqual([
    expect.objectContaining({ title, status: 'active', step_index: total - 1 })
  ]);

  await page.evaluate(() => document.dispatchEvent(new Event('test:release-lara-success')));
  await expect(assistant.getByText(`Done! You completed “${title}”.`)).toBeVisible();
  await expect(submit).not.toHaveClass(highlight);
}

test('shop approves, publishes, and completes Track an order', async ({ page }) => {
  const title = 'Track an order';
  await page.goto('/#applications/demo-shop/workflows');
  const workflow = page.getByRole('row').filter({ hasText: title });
  const dialog = page.getByRole('dialog');
  await expect(workflow.getByText('Under Review', { exact: true })).toBeVisible();
  await workflow.getByRole('button', { name: title }).click();
  await dialog.getByRole('button', { name: 'Approve workflow' }).click();
  await expect(workflow.getByText('Approved', { exact: true })).toBeVisible();
  await workflow.getByRole('button', { name: title }).click();
  await dialog.getByRole('button', { name: 'Publish workflow' }).click();
  await expect(workflow.getByText('Published', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Open host' }).click();

  const assistant = await startWalkthrough(page, 'How do I track an order?');
  const host = page.locator('#host');
  const track = host.getByRole('link', { name: 'Track order' });
  await expectStep(assistant, 1, 3, title, track);
  await track.click();
  const order = host.getByRole('textbox', { name: 'Order number' });
  await expectStep(assistant, 2, 3, title, order);
  await expectPauseAndResume(assistant, 2, 3, title, order);
  await order.fill('LARA-9999');
  await host.getByRole('heading', { name: 'Track your order' }).click();
  await expect(host.locator('[name="orderCode"]:invalid')).toHaveCount(1);
  await expectStep(assistant, 2, 3, title, order);

  await order.fill('LARA-1001');
  await order.press('Tab');
  const submit = host.getByRole('button', { name: 'Find order' });
  await expectStep(assistant, 3, 3, title, submit);
  await expectHostGatedCompletion(page, assistant, 'demo-shop', 3, title, submit, 'Order LARA-1001 is out for delivery.');
});

test('Service Desk completes Create a new customer', async ({ page }) => {
  const title = 'Create a new customer';
  const sampleName = 'Sample Customer';
  await page.goto('/desk/');
  const assistant = await startWalkthrough(page, 'How do I add a new customer?');
  const host = page.locator('#host');
  const directory = host.getByRole('link', { name: 'Customers', exact: true });
  await expectStep(assistant, 1, 5, title, directory);
  await directory.click();
  const create = host.getByRole('link', { name: /New customer/ });
  await expectStep(assistant, 2, 5, title, create);
  await create.click();
  const name = host.getByRole('textbox', { name: 'Customer name' });
  await expectStep(assistant, 3, 5, title, name);
  await name.fill(sampleName);
  await name.press('Tab');

  const email = host.getByRole('textbox', { name: 'Customer email' });
  await expectStep(assistant, 4, 5, title, email);
  await host.getByRole('heading', { name: 'New customer' }).click();
  await expectPauseAndResume(assistant, 4, 5, title, email);
  await email.fill('invalid-email');
  await host.getByRole('heading', { name: 'New customer' }).click();
  await expect(host.locator('[name="email"]:invalid')).toHaveCount(1);
  await expectStep(assistant, 4, 5, title, email);

  await email.fill('sample.customer@example.test');
  await email.press('Tab');
  const submit = host.getByRole('button', { name: 'Save customer' });
  await expectStep(assistant, 5, 5, title, submit);
  await expectHostGatedCompletion(page, assistant, 'demo-desk', 5, title, submit, 'Demo customer saved successfully.');
  await directory.click();
  await expect(host.getByRole('list', { name: 'Customer directory' })).toContainText(sampleName);
});
