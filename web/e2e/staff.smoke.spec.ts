import { test, expect, signInAs } from './fixtures';

// Journey 5: staff tools load for their roles (P05 AR-01, AR-06, AR-13).
test.describe('Staff tools', () => {
  test('driver manifest', async ({ page }) => {
    await signInAs(page, 'driver');
    await page.goto('/staff/driver');
    await expect(page.getByRole('heading', { name: 'First Eleven Driver' })).toBeVisible();
    await expect(page.getByText('Order Pick Up', { exact: false }).first()).toBeVisible();
  });

  test('intake station', async ({ page }) => {
    await signInAs(page, 'intake_staff');
    await page.goto('/mission-control/intake');
    await expect(page.getByRole('heading', { name: 'Central Intake Station' })).toBeVisible();
  });

  // Phase 2 field app (mock mode is open to the mock admin; no database, so nothing is planned)
  test('field app: today, and recording a visit', async ({ page }) => {
    await signInAs(page, 'admin');
    await page.goto('/rep');
    await expect(page.getByRole('tab', { name: 'Today' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('No area planned for you today.')).toBeVisible();
    await page.getByRole('button', { name: 'Record a visit' }).click();
    await page.getByLabel('House number and street').fill('1234 Elm St');
    await page.getByLabel('ZIP').fill('75093');
    await page.getByRole('button', { name: 'Not home' }).click();
    await expect(page.getByText('Recorded: 1234 Elm St: Not home')).toBeVisible();
    await expect(page.getByText(/waiting to send/)).toHaveCount(0);
    await page.getByRole('tab', { name: 'My earnings' }).click();
    await expect(page.getByText(/No rep code is linked/)).toBeVisible();
  });

  // Weak signal (AT-9): offline, the visit waits on the phone; back online, it's sent
  test('field app: a visit recorded with no signal is sent when the signal returns', async ({ page, context }) => {
    await signInAs(page, 'admin');
    await page.goto('/rep');
    await expect(page.getByRole('tab', { name: 'Today' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('tab', { name: 'Record a visit' }).click();
    // Warm the visit route up so the online send isn't a first compile
    await page.request.post('/api/field/visits', { data: {} });
    await context.setOffline(true);
    await page.getByLabel('House number and street').fill('1240 Elm St');
    await page.getByLabel('ZIP').fill('75093');
    await page.getByRole('button', { name: 'Not home' }).click({ timeout: 15_000 });
    await expect(page.getByText('1 visit waiting to send.', { exact: false })).toBeVisible({ timeout: 15_000 });
    await context.setOffline(false);
    await expect(page.getByText(/waiting to send/)).toHaveCount(0, { timeout: 20_000 });
  });

  test('Sales Command Center: plan, visits and neighbourhoods', async ({ page }) => {
    await signInAs(page, 'admin');
    await page.goto('/mission-control/sales');
    await expect(page.getByRole('heading', { name: /^Plan for / })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('tab', { name: 'Visits' }).click();
    await expect(page.getByRole('heading', { name: /^Visits, / })).toBeVisible();
    await page.getByRole('tab', { name: 'Neighbourhoods' }).click();
    await expect(page.getByRole('heading', { name: 'Neighbourhoods' })).toBeVisible();
  });

  test('Mission Control board, with no test-SMS control or B2B Accounts tab', async ({ page }) => {
    await signInAs(page, 'admin');
    await page.goto('/mission-control');
    await expect(page.getByRole('heading', { name: 'Mission Control Ops' })).toBeVisible();
    // Today is the home screen; rules and message tests are under Settings (client 2026-12-01)
    // The tabs appear once the board data has loaded
    await expect(page.getByRole('heading', { name: /Needs action/ })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: /Settings/ }).click();
    await page.getByRole('button', { name: /Zone Minimums/ }).click();
    await expect(page.getByRole('button', { name: /B2B Accounts/ })).toHaveCount(0);
    await page.getByRole('button', { name: /Messaging Dispatch/ }).click();
    await expect(page.getByRole('heading', { name: /Message Log/ })).toBeVisible();
    await expect(page.getByText('Test SMS/WhatsApp')).toHaveCount(0);
    // The order-two rate (client 2026-10-14)
    await page.getByRole('button', { name: /Growth/ }).click();
    await expect(page.getByRole('heading', { name: /Order two in 21 days/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /By week/ })).toBeVisible();
  });
});
