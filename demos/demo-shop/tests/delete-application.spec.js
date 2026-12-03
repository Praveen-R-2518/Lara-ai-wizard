import { expect, test } from './fixtures.js';

test('can cancel, retry, and delete a registered application from More actions', async ({ page }) => {
  const response = await page.request.post('/api/applications', {
    data: { name: 'Temporary website', url: 'https://example.test/' }
  });
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  await page.goto(`/#applications/${id}/details`);
  const menu = page.getByText('More actions', { exact: true });
  const action = page.getByRole('button', { name: 'Delete application' });
  await menu.click();
  await action.click();
  const dialog = page.getByRole('dialog', { name: 'Delete application?' });
  await expect(dialog.getByText('Temporary website')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Temporary website' })).toBeVisible();
  await expect(menu).toBeFocused();

  await page.route('**/api/applications/delete', route => route.fulfill({
    status: 503, json: { error: 'Could not delete application. Try again.' }
  }), { times: 1 });
  await menu.click();
  await action.click();
  const confirm = dialog.getByRole('button', { name: 'Delete application' });
  await confirm.click();
  await expect(dialog.getByRole('alert')).toHaveText('Could not delete application. Try again.');
  await confirm.click();
  await expect(page).toHaveURL(/#applications$/);
  await expect(page.getByText('Application deleted.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Temporary website' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Demo Application' })).toBeVisible();
});
