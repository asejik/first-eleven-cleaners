import { test, expect, skipCookieBanner } from './fixtures';

/** A Monday-Thursday date (Express pickup day) at least 3 days ahead, as YYYY-MM-DD. */
function nextExpressDay(): string {
  const d = new Date();
  d.setDate(d.getDate() + 3);
  while (d.getDay() < 1 || d.getDay() > 4) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Journey 1: a guest books a pickup (P05 AR-13). Mock mode: no card form, nothing saved.
test.describe('Guest booking', () => {
  test.beforeEach(async ({ page }) => {
    await skipCookieBanner(page);
  });

  test('reaches Review with the right subtotal; Express is not offered while it is switched off', async ({ page }) => {
    await page.goto('/book');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Where Should We Pick Up?');

    await page.getByLabel('Full Name').fill('Smoke Guest');
    await page.getByLabel('Email').fill('smoke.guest@example.com');
    await page.getByLabel('Mobile Phone').fill('(214) 555-0100');
    await page.getByLabel('Street Address').fill('100 Main St');
    await page.getByLabel('ZIP Code').fill('75205');
    await page.getByRole('button', { name: /Continue to Garments/ }).click();

    await page.getByRole('button', { name: /Dry Cleaning Only/ }).click();
    const addShirt = page.getByRole('button', { name: 'Increase Shirt (dry clean) quantity' });
    await addShirt.click();
    await addShirt.click();
    await page.getByRole('button', { name: 'Increase Dress (formal) quantity' }).click();
    await page.getByRole('button', { name: /Choose Pickup Time/ }).click();
    // Express is offered only on Monday-Thursday pickups, so don't depend on today's weekday
    await page.getByRole('button', { name: 'Change' }).click();
    await page.getByLabel('Pickup Date').fill(nextExpressDay());

    // Express stays off until the plant confirms in writing (client 2026-10-07, 8E)
    await expect(page.getByText(/24-Hour Express is coming soon/)).toBeVisible();
    await expect(page.getByRole('button', { name: /24-Hr Express/ })).toHaveCount(0);
    await page.getByRole('button', { name: /Review Order & Pricing/ }).click();

    // 2 x $8.99 + $27.99
    const subtotalRow = page.locator('div', { hasText: /^Garment Subtotal/ }).last();
    await expect(subtotalRow).toContainText('$45.97');
  });

  // Phase 2, "Book with them" (AT-7, AT-8)
  test('a "Book with them" link fills in the form, and the token leaves the address bar', async ({ page }) => {
    let sent: { token?: string } = {};
    await page.route('**/api/field/handoff/resolve', async (route) => {
      sent = route.request().postDataJSON();
      await route.fulfill({ json: { prefill: { full_name: 'Maria Lopez', phone: '+12145550101', email: 'maria@example.com', street: '1234 Elm St', unit: '', zip: '75093' } } });
    });
    await page.goto('/book?rep=1D-W1-JM#lead=the-token');
    await expect(page.getByLabel('Full Name')).toHaveValue('Maria Lopez');
    await expect(page.getByLabel('Email')).toHaveValue('maria@example.com');
    await expect(page.getByLabel('Mobile Phone')).toHaveValue('+12145550101');
    await expect(page.getByLabel('Street Address')).toHaveValue('1234 Elm St');
    await expect(page.getByLabel('ZIP Code')).toHaveValue('75093');
    await expect(page.getByText(/Please check them/)).toBeVisible();
    expect(sent.token).toBe('the-token');
    expect(page.url()).toMatch(/\/book\?rep=1D-W1-JM$/);
    // Everything can be changed, like any booking
    await page.getByLabel('Full Name').fill('Maria L. Lopez');
    await expect(page.getByLabel('Full Name')).toHaveValue('Maria L. Lopez');
    // Back returns to the booking form, still without the token
    await page.getByRole('link', { name: /^Sign In →/ }).click();
    await expect(page).toHaveURL(/\/login/, { timeout: 30_000 });
    await page.goBack();
    await expect(page.getByLabel('Full Name')).toBeVisible({ timeout: 15_000 });
    expect(page.url()).not.toContain('lead');
  });

  test('a link never mixes with details already typed', async ({ page }) => {
    let answer = () => {};
    const typed = new Promise<void>((done) => (answer = done));
    await page.route('**/api/field/handoff/resolve', async (route) => {
      await typed;
      await route.fulfill({ json: { prefill: { full_name: 'Maria Lopez', phone: '+12145550101', email: 'maria@example.com', street: '1234 Elm St', unit: '', zip: '75093' } } });
    });
    await page.goto('/book?rep=1D-W1-JM#lead=the-token');
    await page.getByLabel('Full Name').fill('Nina Next');
    const answered = page.waitForResponse('**/api/field/handoff/resolve');
    answer();
    await answered;
    await expect(page.getByLabel('Full Name')).toHaveValue('Nina Next');
    await expect(page.getByLabel('Street Address')).toHaveValue('');
    await expect(page.getByText(/Please check them/)).toHaveCount(0);
  });

  test('a link with nothing to fill in opens the normal, empty form', async ({ page }) => {
    await page.route('**/api/field/handoff/resolve', (route) => route.fulfill({ json: { prefill: null } }));
    const answered = page.waitForResponse('**/api/field/handoff/resolve');
    await page.goto('/book?rep=1D-W1-JM#lead=old');
    await answered;
    await expect(page.getByLabel('Full Name')).toHaveValue('');
    await expect(page.getByText(/Please check them/)).toHaveCount(0);
  });

  // Client 2026-10-07, 8C: Zone 5 shows its fee line the moment the address resolves;
  // beyond the routes, the waitlist
  // Zone 5 waits for its first run date (set in Mission Control); until then, the waitlist
  test('Extended Reach is "coming soon" until its first run is set; far addresses get the waitlist', async ({ page }) => {
    await page.goto('/book');
    await page.getByLabel('Street Address').fill('100 Fort Worth Hwy');
    await page.getByLabel('ZIP Code').fill('76086'); // Weatherford
    await expect(page.getByText(/Extended Reach is coming soon/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Join the waitlist' })).toBeVisible();

    await page.getByLabel('ZIP Code').fill('90210');
    await expect(page.getByText('Not in your area yet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Join the waitlist' })).toBeVisible();
  });

  test('the Eleven concierge opens', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Concierge/i }).click();
    await expect(page.getByPlaceholder(/Ask Eleven/i)).toBeVisible();
  });
});
