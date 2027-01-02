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
    await expect(page.getByRole('heading', { name: /Your rank this week/ })).toBeVisible();
    await expect(page.getByText(/No rep code is linked/)).toBeVisible();
  });

  // Walk list: tap the address, then what happened; add a door; the list survives a lost signal
  test('field app: the walk list records a visit in two taps', async ({ page }) => {
    let fail = false;
    await page.route('**/api/field/walk-list', (route) => {
      if (fail) return route.abort();
      return route.fulfill({
        json: {
          date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }),
          areas: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              name: 'Addison',
              territory_id: '1A',
              zips: ['75001'],
              doors: [
                { id: 'd1', street: '1 Elm St', unit: null, zip: '75001', block: 1, kind: 'home', business_name: null, last: null, dnk: false },
                { id: 'd2', street: '3 Elm St', unit: null, zip: '75001', block: 1, kind: 'business', business_name: 'Ace Dental', last: null, dnk: false },
                { id: 'd3', street: '5 Elm St', unit: null, zip: '75001', block: 1, kind: 'home', business_name: null, last: { outcome: 'do_not_knock', date: '2027-01-01' }, dnk: true },
                { id: 'd4', street: '9 Oak Ln', unit: null, zip: '75001', block: 2, kind: 'home', business_name: null, last: null, dnk: false },
              ],
            },
          ],
        },
      });
    });
    await signInAs(page, 'admin');
    await page.goto('/rep');
    await expect(page.getByRole('tab', { name: 'Today' })).toBeVisible({ timeout: 30_000 });
    await page.request.post('/api/field/visits', { data: {} });
    await page.getByRole('tab', { name: 'Walk list' }).click();
    await expect(page.getByRole('heading', { name: 'Walk list: Addison' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('4 doors, 3 still to do.')).toBeVisible();
    await expect(page.getByLabel('Block')).toContainText('Block 1 (2 of 3 to do)');

    // Two taps: the door, then the outcome
    const sent = page.waitForRequest((r) => r.url().includes('/api/field/visits') && r.method() === 'POST' && Boolean(r.postDataJSON()?.street));
    await page.getByRole('button', { name: /^3 Elm St/ }).click();
    await page.getByRole('button', { name: 'Not home', exact: true }).click();
    expect((await sent).postDataJSON()).toMatchObject({ street: '3 Elm St', zip: '75001', outcome: 'not_home' });
    await expect(page.getByText('Recorded: 3 Elm St: Not home')).toBeVisible();
    await expect(page.getByRole('button', { name: /^3 Elm St.*Not home, today/ })).toBeVisible();
    await expect(page.getByText('4 doors, 2 still to do.')).toBeVisible();

    // A do-not-knock door can't be recorded
    await page.getByRole('button', { name: /^5 Elm St/ }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Do not knock' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Not home', exact: true })).toHaveCount(0);

    // Add a door: it joins this block and is sent with the area
    await page.getByRole('button', { name: 'Add a door' }).click();
    await expect(page.getByRole('heading', { name: 'Add a door to Block 1' })).toBeVisible();
    await page.getByLabel('House number and street').fill('3 Elm Street');
    await expect(page.getByText(/already on the list/)).toBeVisible();
    await page.getByLabel('House number and street').fill('7 Elm St');
    const added = page.waitForRequest((r) => r.url().includes('/api/field/visits') && r.method() === 'POST' && r.postDataJSON()?.street === '7 Elm St');
    await page.getByRole('button', { name: 'Interested', exact: true }).click({ timeout: 15_000 });
    expect((await added).postDataJSON()).toMatchObject({ zip: '75001', outcome: 'interested', door: { neighbourhood_id: '11111111-1111-4111-8111-111111111111', block: 1 } });
    await expect(page.getByRole('button', { name: /^7 Elm St.*Interested, today/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add them as a prospect' })).toBeVisible();

    // With no signal, the list loaded earlier today opens, still marked
    fail = true;
    await page.reload();
    await page.getByRole('tab', { name: 'Walk list' }).click({ timeout: 30_000 });
    await expect(page.getByText(/No signal: showing the list loaded earlier today/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: /^3 Elm St.*Not home, today/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^7 Elm St/ })).toBeVisible();
    await page.getByLabel('Find a door').fill('oak');
    await expect(page.getByRole('button', { name: /^9 Oak Ln/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^1 Elm St/ })).toHaveCount(0);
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

  // New prospect (AT-3): after "Interested", the address carries over; consent is ticked per channel
  test('field app: a prospect added after a visit, with consent', async ({ page }) => {
    await signInAs(page, 'admin');
    await page.goto('/rep');
    await expect(page.getByRole('tab', { name: 'Today' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('tab', { name: 'Record a visit' }).click();
    await page.getByLabel('House number and street').fill('1250 Elm St');
    await page.getByLabel('ZIP').fill('75093');
    await page.getByRole('button', { name: 'Interested', exact: true }).click({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Add them as a prospect' }).click();
    await expect(page.getByRole('heading', { name: 'New prospect' })).toBeVisible();
    await expect(page.getByLabel('House number and street')).toHaveValue('1250 Elm St');
    await page.getByLabel('Name', { exact: true }).fill('Maria Lopez');
    await page.getByLabel('Mobile').fill('214 555 0101');
    // Texts are shown but off until the registration covers marketing
    await expect(page.getByLabel('Text me offers')).toBeDisabled();
    await expect(page.getByText('at the number or email you gave us')).toBeVisible();
    const callMe = page.getByLabel('Call me about First Eleven Cleaners');
    await callMe.check();
    // The tick is for the number they gave: a corrected number needs a new tick
    await page.getByLabel('Mobile').fill('214 555 0102');
    await expect(callMe).not.toBeChecked();
    await callMe.check();
    const sent = page.waitForRequest((r) => r.url().includes('/api/field/prospects') && r.method() === 'POST');
    await page.getByRole('button', { name: 'Save prospect' }).click();
    expect((await sent).postDataJSON()).toMatchObject({ consent: { phone: true, email: false }, consent_version: '2027-01.2' });
    await expect(page.getByText('Maria Lopez: Prospect saved.')).toBeVisible({ timeout: 15_000 });
  });

  // Weak signal (AT-9): a visit and a prospect wait together, then both are sent
  test('field app: a visit and a prospect recorded with no signal are both sent', async ({ page, context }) => {
    await signInAs(page, 'admin');
    await page.goto('/rep');
    await expect(page.getByRole('tab', { name: 'Today' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('tab', { name: 'Record a visit' }).click();
    await page.request.post('/api/field/visits', { data: {} });
    await page.request.post('/api/field/prospects', { data: {} });
    await context.setOffline(true);
    await page.getByLabel('House number and street').fill('1260 Elm St');
    await page.getByLabel('ZIP').fill('75093');
    await page.getByRole('button', { name: 'Call back later' }).click({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Add them as a prospect' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Sam Park');
    await page.getByLabel('Email', { exact: true }).fill('sam@example.com');
    await page.getByRole('button', { name: 'Save prospect' }).click();
    await expect(page.getByText('2 waiting to send.', { exact: false })).toBeVisible({ timeout: 15_000 });
    await context.setOffline(false);
    await expect(page.getByText(/waiting to send/)).toHaveCount(0, { timeout: 20_000 });
  });

  // Follow-ups and Prospects (AT-1): reached from Today; mock mode has no data, so both are empty
  test('field app: follow-ups from Today, and my prospects', async ({ page }) => {
    await signInAs(page, 'admin');
    await page.goto('/rep');
    await expect(page.getByRole('tab', { name: 'Today' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Follow-ups: none due today' }).click();
    await expect(page.getByRole('heading', { name: 'Follow-ups' })).toBeVisible();
    await expect(page.getByText('Nothing to follow up in the next two weeks.')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('tab', { name: 'Prospects', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'My prospects' })).toBeVisible();
    await expect(page.getByText('No prospects yet.')).toBeVisible({ timeout: 15_000 });
  });

  // Starter bags (AT-6, AT-9): handed out from Today with no signal, counted at once, sent later
  test('field app: a starter bag handed out with no signal is sent when the signal returns', async ({ page, context }) => {
    await signInAs(page, 'admin');
    await page.goto('/rep');
    await expect(page.getByRole('tab', { name: 'Today' })).toBeVisible({ timeout: 30_000 });
    await page.request.post('/api/field/materials', { data: {} });
    await page.getByRole('button', { name: 'Starter bags on hand: 0' }).click();
    await expect(page.getByRole('heading', { name: 'Starter bag' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hand out' })).toBeDisabled();
    await context.setOffline(true);
    await page.getByLabel('House number and street').fill('1270 Elm St');
    await page.getByLabel('ZIP').fill('75093');
    await page.getByLabel('How many').fill('3');
    // A double tap is one hand-out of 3
    await page.getByRole('button', { name: 'Hand out' }).dblclick({ timeout: 15_000 });
    await expect(page.getByText('Handed out: 1270 Elm St: 3 × Starter bag')).toBeVisible();
    await expect(page.getByText('1 waiting to send.', { exact: false })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('On hand: -3')).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByText(/waiting to send/)).toHaveCount(0, { timeout: 20_000 });
  });

  test('field app: a visit with a starter bag', async ({ page }) => {
    await signInAs(page, 'admin');
    await page.goto('/rep');
    await expect(page.getByRole('tab', { name: 'Today' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('tab', { name: 'Record a visit' }).click();
    await page.getByLabel('House number and street').fill('1280 Elm St');
    await page.getByLabel('ZIP').fill('75093');
    await page.getByLabel('Handed out a starter bag').check();
    await page.getByRole('button', { name: 'Interested', exact: true }).click({ timeout: 15_000 });
    await expect(page.getByText('Recorded: 1280 Elm St: Interested, starter bag')).toBeVisible();
    await expect(page.getByLabel('Handed out a starter bag')).not.toBeChecked();
    // The street and ZIP are still there after leaving the tab, and the first outcomes need no scrolling
    await page.getByRole('tab', { name: 'Today' }).click();
    await page.getByRole('tab', { name: 'Record a visit' }).click();
    await expect(page.getByLabel('House number and street')).toHaveValue('1280 Elm St');
    await expect(page.getByLabel('ZIP')).toHaveValue('75093');
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByRole('button', { name: 'Not home', exact: true })).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Interested', exact: true })).toBeInViewport();
  });

  // "Sales" in the owner's menu and beside Mission Control's tabs, only while the sales tools are open
  test('Mission Control: the Sales link shows while the sales tools are open', async ({ page, isMobile }) => {
    let mode = 'off';
    await page.route('**/api/mission-control/sales-switch', (route) => route.fulfill({ json: { mode, testers: [] } }));
    await signInAs(page, 'admin');
    await page.goto('/mission-control');
    await expect(page.getByRole('button', { name: /Growth/ })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('link', { name: /Sales Command Center/ })).toHaveCount(0);
    mode = 'field_test';
    await page.reload();
    const link = page.getByRole('link', { name: 'Sales Command Center', exact: true });
    await expect(link).toBeVisible({ timeout: 30_000 });
    await expect(link).toHaveAttribute('href', '/mission-control/sales');
    if (!isMobile) await expect(page.getByRole('navigation').getByRole('link', { name: 'Sales', exact: true }).first()).toBeVisible();
  });

  // Book with them and My QR (AT-7): the code is drawn on the phone; offline, their own code shows
  test('field app: save a prospect and book with them, and My QR', async ({ page, context }) => {
    await signInAs(page, 'admin');
    await page.goto('/rep');
    await expect(page.getByRole('tab', { name: 'Today' })).toBeVisible({ timeout: 30_000 });
    await page.request.post('/api/field/prospects', { data: {} });
    await page.request.post('/api/field/handoff', { data: {} });
    await page.getByRole('tab', { name: 'My QR' }).click();
    await expect(page.getByRole('img', { name: 'QR code for booking with code 1D-W1-JM' })).toBeVisible({ timeout: 15_000 });

    await page.getByRole('tab', { name: 'New prospect' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Maria Lopez');
    await page.getByLabel('Mobile').fill('214 555 0101');
    await page.getByRole('button', { name: 'Save and book with them' }).click();
    await expect(page.getByRole('heading', { name: 'Book with Maria Lopez' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('img', { name: 'QR code for Maria Lopez to book' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: '‹ Back' }).click();

    await context.setOffline(true);
    await page.getByLabel('Name', { exact: true }).fill('Sam Park');
    await page.getByLabel('Mobile').fill('214 555 0102');
    await page.getByRole('button', { name: 'Save and book with them' }).click();
    await expect(page.getByText(/Sam Park is saved on this phone/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('img', { name: 'QR code for booking with code 1D-W1-JM' })).toBeVisible();
    // Back online, it's sent and their own link takes over
    await context.setOffline(false);
    await expect(page.getByRole('img', { name: 'QR code for Sam Park to book' })).toBeVisible({ timeout: 40_000 });
  });

  test('Sales Command Center: plan, visits and neighbourhoods', async ({ page }) => {
    await signInAs(page, 'admin');
    await page.goto('/mission-control/sales');
    await expect(page.getByRole('heading', { name: 'Mission 1,000' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Nothing needs you right now.')).toBeVisible();
    await page.getByRole('tab', { name: 'Assignments' }).click();
    await expect(page.getByRole('heading', { name: /^Plan for / })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('tab', { name: 'Visits' }).click();
    await expect(page.getByRole('heading', { name: /^Visits, / })).toBeVisible();
    await page.getByRole('tab', { name: 'Prospects' }).click();
    await expect(page.getByRole('heading', { name: 'Prospects' })).toBeVisible();
    await expect(page.getByText('No prospects yet.')).toBeVisible();
    await page.getByRole('tab', { name: 'Follow-ups' }).click();
    await expect(page.getByRole('heading', { name: 'Follow-ups' })).toBeVisible();
    await expect(page.getByText('No follow-ups due in the next two weeks.')).toBeVisible();
    await page.getByRole('tab', { name: 'Materials' }).click();
    await expect(page.getByRole('heading', { name: 'Stock' })).toBeVisible();
    await expect(page.getByText('No stock given yet.')).toBeVisible();
    await expect(page.getByText('Nothing handed out this week.')).toBeVisible();
    await expect(page.getByLabel('Name of Starter bag')).toHaveValue('Starter bag');
    await page.getByRole('tab', { name: 'Neighbourhoods' }).click();
    await expect(page.getByRole('heading', { name: 'Neighbourhoods' })).toBeVisible();
  });

  // The whole plan row, Note and Save included, fits a 1,280px laptop without scrolling sideways
  // Block assignments: blocks on the daily plan, and a week loaded by paste
  test('Assignments: plan by block and load a week', async ({ page }) => {
    const saved: Record<string, unknown>[] = [];
    await page.route('**/api/sales/assignments**', (route) => {
      if (route.request().method() === 'PUT') {
        saved.push(route.request().postDataJSON());
        return route.fulfill({ json: { assignment: {} } });
      }
      return route.fulfill({
        json: {
          date: '2027-01-05', today: '2027-01-01',
          associates: [{ id: 'a1', name: 'Ada Obi', codes: [{ code: '1A-W1-AO', territory_id: '1A' }] }],
          assignments: [{ id: 's1', associate_id: 'a1', rep_code: '1A-W1-AO', territory_id: '1A', neighbourhood_id: 'n1', target_doors: 40, target_prospects: 5, target_bookings: 1, notes: '', blocks: [1, 2, 3] }],
          neighbourhoods: [{ id: 'n1', territory_id: '1A', name: 'Addison' }],
          territories: [{ id: '1A', name: 'Home Turf' }],
          lastKnocked: { neighbourhoods: {}, territories: {} },
        },
      });
    });
    const sent: { save: boolean; week_start: string; rows: Record<string, unknown>[] }[] = [];
    await page.route('**/api/sales/assignments/week**', (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ json: { week: '2027-01-04', today: '2027-01-01', plans: [{ date: '2027-01-05', associate_id: 'a1', associate: 'Ada Obi', area: 'Addison', blocks: [1, 2, 3] }] } });
      }
      const body = route.request().postDataJSON();
      sent.push(body);
      return route.fulfill({ json: { saved: body.save, added: 1, replaced: 0, refused: [{ line: 3, what: 'Tue, Zed, Addison', reason: 'No active associate called "Zed". Use their name as on the Assignments tab, or their rep code.' }] } });
    });
    await signInAs(page, 'admin');
    await page.goto('/mission-control/sales');
    await page.getByRole('tab', { name: 'Assignments' }).click({ timeout: 30_000 });

    // The day's blocks show as typed, and a change is saved as numbers
    const blocks = page.getByLabel('Blocks for Ada Obi');
    await expect(blocks).toHaveValue('1-3', { timeout: 30_000 });
    await blocks.fill('2, 5-6');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toMatchObject({ associate_id: 'a1', neighbourhood_id: 'n1', blocks: [2, 5, 6] });
    expect(saved[0]).not.toHaveProperty('blocksText');

    // The week at a glance
    await expect(page.getByRole('heading', { name: 'Week of Mon, Jan 4' })).toBeVisible();
    const week = page.getByRole('table', { name: 'The week’s plan' });
    await expect(week.getByText('Blocks 1-3')).toBeVisible();
    await expect(week.getByText('Not planned').first()).toBeVisible();

    // Paste, check (nothing saved), then save
    await expect(page.getByRole('button', { name: 'Check the plan' })).toBeDisabled();
    await page.getByLabel('Week plan rows').fill('day,associate,area,blocks\nMon,Ada Obi,Addison,1-3\nTue,Zed,Addison,');
    await expect(page.getByText('2 rows, with a header row.')).toBeVisible();
    await page.getByRole('button', { name: 'Check the plan' }).click();
    await expect(page.getByText('Ready to save: 1 new, 0 replaced. 1 refused (not saved):')).toBeVisible();
    await expect(page.getByText(/No active associate called "Zed"/)).toBeVisible();
    expect(sent[0]).toMatchObject({ save: false, week_start: '2027-01-04', rows: [{ line: 2, day: 'Mon', associate: 'Ada Obi', area: 'Addison', blocks: '1-3' }, { line: 3, associate: 'Zed' }] });
    await page.getByRole('button', { name: 'Save 1 plan' }).click();
    await expect(page.getByText('Saved: 1 new, 0 replaced.')).toBeVisible();
    expect(sent[1].save).toBe(true);
    await expect(page.getByLabel('Week plan rows')).toHaveValue('');
  });

  // The client's design (2027-01-03): figures as tiles, the pipeline as tiles, territory bars, a leaderboard
  test('Sales Command Center: the Overview in the client\'s design', async ({ page }) => {
    await page.route('**/api/sales/overview**', (route) =>
      route.fulfill({
        json: {
          period: 'week', from: '2027-01-04', to: '2027-01-10', today: '2027-01-06', tomorrow: '2027-01-07',
          mission: { count: 23, target: 1000 },
          totals: { doors: 600, prospects: 75, bookings: 30, paid: 23, overdue: 2 },
          associates: [
            { person: 'b', name: 'Bo Chen', doors: 280, prospects: 35, bookings: 13, paid: 10 },
            { person: 'a', name: 'Ada Obi', doors: 320, prospects: 40, bookings: 17, paid: 13 },
          ],
          stages: [{ key: 'new', label: 'New', count: 75 }, { key: 'follow_up', label: 'Follow-up', count: 25 }, { key: 'booked', label: 'Booked', count: 30 }],
          territories: [{ id: '1A', name: 'Home Turf', count: 8, target: 11 }, { id: '1B', name: 'North Dallas', count: 0, target: 11 }],
          needs: { duplicates: 0, overdue: 0, stock: [], unplanned: [] },
        },
      })
    );
    await signInAs(page, 'admin');
    await page.goto('/mission-control/sales');
    await expect(page.getByRole('heading', { name: 'Sales Command Center' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Mission 1,000 · Customer Acquisition & Territory Growth')).toBeVisible();
    await expect(page.getByText('Doors approached')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('New paying customers')).toBeVisible();
    await expect(page.getByText('Active field associates')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Live Customer Acquisition Pipeline' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Territory Acquisition Performance' })).toBeVisible();
    await expect(page.getByRole('progressbar', { name: '1A Home Turf' })).toHaveAttribute('aria-valuenow', '8');
    await expect(page.getByText('8/11')).toBeVisible();
    // The leaderboard puts the most paid first, whatever order the server gave
    const rows = page.getByRole('table', { name: 'Field sales leaderboard, this week' }).getByRole('row');
    await expect(rows.nth(1)).toContainText('Ada Obi');
    await expect(rows.nth(2)).toContainText('Bo Chen');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  });

  // Coverage (door lists part 4): counts per area, and per block on request
  test('Coverage: doors knocked by area and block', async ({ page }) => {
    const count = (doors: number, knocked: number, again: number, never: number, dnk: number, last: string | null) => ({ doors, knocked, again, never, dnk, last });
    const asked: string[] = [];
    await page.route('**/api/sales/coverage**', (route) => {
      asked.push(new URL(route.request().url()).searchParams.get('territory') || '');
      return route.fulfill({
        json: {
          today: '2027-01-06',
          territory: '1A',
          territories: [{ id: '1A', name: 'Home Turf', doors: 1600 }, { id: '1B', name: 'North', doors: 40 }],
          total: count(1600, 400, 120, 1190, 10, '2027-01-05'),
          areas: [
            { id: 'n1', name: 'Addison', active: true, ...count(1000, 400, 120, 590, 10, '2027-01-05'), blocks: [{ block: 1, ...count(600, 400, 120, 190, 10, '2027-01-05') }, { block: null, ...count(400, 0, 0, 400, 0, null) }] },
            { id: 'n2', name: 'Bent Tree', active: true, ...count(600, 0, 0, 600, 0, null), blocks: [] },
          ],
        },
      });
    });
    await signInAs(page, 'admin');
    await page.goto('/mission-control/sales');
    await page.getByRole('tab', { name: 'Coverage' }).click({ timeout: 30_000 });

    await expect(page.getByText('400 of 1,600 doors knocked (25%). Still to knock: 1,310 (1,190 never visited, 120 due a second visit).')).toBeVisible({ timeout: 30_000 });
    const table = page.getByRole('table', { name: 'Coverage by area' });
    const addison = table.getByRole('row', { name: /^Addison/ });
    await expect(addison).toContainText('1,000');
    await expect(addison).toContainText('400 (40%)');
    await expect(addison).toContainText('Tue, Jan 5');
    await expect(table.getByRole('row', { name: /^Bent Tree/ })).toContainText('Never');
    await expect(table.getByRole('row', { name: /^All areas/ })).toContainText('1,600');

    // Blocks only on request, and only for an area that has them
    await expect(table.getByText('Block 1')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Show blocks: Bent Tree' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show blocks: Addison' }).click();
    await expect(table.getByRole('row', { name: /^Block 1/ })).toContainText('400 (67%)');
    await expect(table.getByRole('row', { name: /^No block/ })).toContainText('400');

    // Another territory is asked for by its id
    await page.getByLabel('Territory').selectOption('1B');
    await expect.poll(() => asked.at(-1)).toBe('1B');
  });

  test('Assignments: the plan table fits a laptop screen', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Laptop layout');
    const territory = { id: '1A', name: 'Home Turf — Farmers Branch · Addison · Carrollton' };
    const names = ['Ada', 'Bo', 'Idowu Itiola - Lead Sales Rep'];
    await page.route('**/api/sales/assignments**', (route) =>
      route.fulfill({
        json: {
          date: '2027-01-05', today: '2027-01-01',
          associates: names.map((name, i) => ({ id: `a${i}`, name, codes: [{ code: `1A-W1-A${i}`, territory_id: '1A' }] })),
          assignments: names.map((_, i) => ({
            id: `s${i}`, associate_id: `a${i}`, rep_code: `1A-W1-A${i}`, territory_id: '1A', neighbourhood_id: 'n1',
            target_doors: 40, target_prospects: 5, target_bookings: 1, notes: '3 to 6 PM',
          })),
          neighbourhoods: [{ id: 'n1', territory_id: '1A', name: 'Carrollton South' }],
          territories: [territory],
          lastKnocked: { neighbourhoods: {}, territories: {} },
        },
      }),
    );
    await signInAs(page, 'admin');
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/mission-control/sales');
    await page.getByRole('tab', { name: 'Assignments' }).click({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Plan for Tue, Jan 5' })).toBeVisible({ timeout: 30_000 });
    const table = page.getByRole('table');
    const fits = await table.evaluate((el) => el.parentElement!.scrollWidth <= el.parentElement!.clientWidth);
    expect(fits).toBe(true);
    await expect(page.getByRole('button', { name: 'Remove' }).last()).toBeInViewport();
    await expect(page.getByLabel('Note for Ada')).toBeInViewport();
  });

  // Door lists: paste rows, check them (nothing saved), then load the ones that pass
  test('Neighbourhoods: check and load a pasted door list', async ({ page }) => {
    await page.route('**/api/sales/neighbourhoods', (route) =>
      route.fulfill({ json: { territories: [{ id: '1A', name: 'Home Turf' }], neighbourhoods: [{ id: 'n1', territory_id: '1A', name: 'Addison', zips: ['75001'], notes: null, active: true }] } })
    );
    let loaded = false;
    const sent: { save: boolean; doors: { line: number; street: string; area: string }[] }[] = [];
    await page.route('**/api/sales/doors', (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { areas: loaded ? { n1: { doors: 1, blocks: 1 } } : {} } });
      const body = route.request().postDataJSON();
      sent.push(body);
      if (body.save) loaded = true;
      return route.fulfill({ json: { saved: body.save, added: 1, updated: 0, refused: [{ line: 3, address: 'Elm St, 75001', reason: 'Needs a house number, a street and a 5-digit ZIP.' }] } });
    });
    await signInAs(page, 'admin');
    await page.goto('/mission-control/sales');
    await page.getByRole('tab', { name: 'Neighbourhoods' }).click({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Load a door list' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Check the list' })).toBeDisabled();
    await page.getByLabel('Territory of the door list').selectOption('1A');
    await page.getByLabel('Door list rows').fill('Address,Unit,ZIP,Area,Block,Type,Business name\n1234 Elm St,,75001,Addison,1,home,\nElm St,,75001,Addison,1,home,');
    await expect(page.getByText('2 rows, with a header row.')).toBeVisible();
    await page.getByRole('button', { name: 'Check the list' }).click();
    await expect(page.getByText('Ready to load: 1 new, 0 updated. 1 refused (not loaded):')).toBeVisible();
    await expect(page.getByText('Needs a house number, a street and a 5-digit ZIP.')).toBeVisible();
    expect(sent[0]).toMatchObject({ save: false, territory_id: '1A', doors: [{ line: 2, street: '1234 Elm St', area: 'Addison' }, { line: 3, street: 'Elm St' }] });
    await page.getByRole('button', { name: 'Load 1 door' }).click();
    await expect(page.getByText('Loaded: 1 new, 0 updated.')).toBeVisible();
    expect(sent[1].save).toBe(true);
    await expect(page.getByLabel('Door list rows')).toHaveValue('');
    await expect(page.getByRole('cell', { name: '1 in 1 block' })).toBeVisible();
  });

  // Mock mode has no prospects, so the two APIs are answered here
  test('Prospects: review a possible duplicate, merge it, and export the list', async ({ page }) => {
    const person = (id: string, name: string, over = {}) => ({
      id, full_name: name, phone: '+12145550101', email: null, street: '1234 Elm St', unit: null, zip: '75093', territory_id: 'P1', stage: 'new', interest: null,
      owner_name: 'Ada', rep_code: null, duplicate: false, is_test: false, created_at: '2026-12-01T12:00:00Z', consent: { phone: null, email: null }, next_follow_up: null,
      do_not_contact: false, counts: { visits: 1, hand_outs: 0, follow_ups: 0, bookings: 0 }, ...over,
    });
    const first = person('p1', 'Maria Lopez');
    const planned = { due_at: '2027-01-05T15:00:00Z', channel: 'phone' };
    const second = person('p2', 'M. Lopez', { duplicate: true, owner_name: 'Bo', phone: '+12145550199', next_follow_up: planned });
    let merged: unknown = null;
    await page.route('**/api/sales/prospects?**', (route) =>
      route.request().url().includes('format=csv')
        ? route.fulfill({ contentType: 'text/csv', headers: { 'Content-Disposition': 'attachment; filename="prospects-2026-12-23.csv"' }, body: 'Name' })
        : route.fulfill({ json: { prospects: merged ? [first] : [second, first], limited: false } })
    );
    await page.route('**/api/sales/duplicates**', async (route) => {
      if (route.request().method() === 'POST') {
        merged = route.request().postDataJSON();
        return route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({ json: { flagged_id: 'p2', matches: ['household'], blocked: null, records: [first, second] } });
    });
    await signInAs(page, 'admin');
    await page.goto('/mission-control/sales');
    await page.getByRole('tab', { name: 'Prospects' }).click({ timeout: 30_000 });

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    expect((await download).suggestedFilename()).toBe('prospects-2026-12-23.csv');

    await page.getByRole('button', { name: 'Review the possible duplicate of M. Lopez' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('These two share the same household.')).toBeVisible();
    // The first registered is kept unless the manager chooses the other
    await expect(dialog.getByRole('radio', { name: /Maria Lopez/ })).toBeChecked();
    await expect(dialog.getByText('The stage will be Follow-up.')).toBeVisible();
    await expect(dialog.getByText(/The planned call won.t show on the phone/)).toBeVisible();
    await expect(dialog.getByText(/Not carried over: the phone \+12145550199/)).toBeVisible();
    await dialog.getByRole('radio', { name: /M\. Lopez/ }).check();
    await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
    expect(merged).toBeNull();
    await dialog.getByRole('button', { name: 'Yes, merge' }).click();
    await expect(dialog).toBeHidden();
    expect(merged).toEqual({ action: 'merge', keep_id: 'p2', remove_id: 'p1' });
    await expect(page.getByText('Possible duplicate', { exact: true })).toHaveCount(0);
  });

  // Mock mode has no sales, so the APIs are answered here
  test('Overview and Pipeline: Mission 1,000, what needs the manager, and a stage opened', async ({ page }) => {
    await page.route('**/api/sales/overview**', (route) => {
      const month = route.request().url().includes('period=month');
      return route.fulfill({
        json: {
          period: month ? 'month' : 'week', from: month ? '2026-12-01' : '2026-12-21', to: month ? '2026-12-31' : '2026-12-27', today: '2026-12-23', tomorrow: '2026-12-24',
          mission: { count: 214, target: 1000 }, totals: { doors: month ? 940 : 212, prospects: 31, bookings: 6, paid: 3, overdue: 2 },
          associates: [{ person: 'a1', name: 'Ada Obi', doors: 212, prospects: 31, bookings: 6, paid: 3 }],
          stages: [{ key: 'new', label: 'New', count: 12 }, { key: 'booked', label: 'Booked', count: 4 }],
          needs: { duplicates: 1, overdue: 2, stock: [{ name: 'Ada Obi', item: 'Starter bag', on_hand: 3, flag: 'low' }], unplanned: ['Bo Chen'] },
        },
      });
    });
    const stages = [['new', 'New', 12], ['contacted', 'Contacted', 7], ['follow_up', 'Follow-up', 9], ['booked', 'Booked', 4], ['customer', 'Customer', 2], ['not_interested', 'Not interested', 5], ['do_not_contact', 'Do not contact', 1]];
    await page.route('**/api/sales/pipeline**', (route) =>
      route.fulfill({ json: { stages: stages.map(([key, label, count]) => ({ key, label, count })), testsShown: true, testLeftOut: 0, next: { won: 6, fromProspect: 4, paid: 3, second: 1, stillOpen: 1, routine: 1 } } })
    );
    await page.route('**/api/sales/prospects?**', (route) =>
      route.fulfill({
        json: {
          limited: false,
          prospects: route.request().url().includes('stage=booked') ? [{ id: 'p1', full_name: 'Maria Lopez', owner_name: 'Ada Obi', is_test: false, created_at: '2026-12-20T15:00:00Z', next_follow_up: null }] : [],
        },
      })
    );
    await signInAs(page, 'admin');
    await page.goto('/mission-control/sales');
    await expect(page.getByRole('progressbar', { name: 'Mission 1,000' })).toHaveAttribute('aria-valuenow', '214', { timeout: 30_000 });
    await expect(page.getByText('Ada Obi is low on Starter bag: 3 left')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Live Customer Acquisition Pipeline' })).toBeVisible();
    await expect(page.getByText('12', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'This month' }).click();
    await expect(page.getByText('940', { exact: true })).toBeVisible();
    // Nothing is wider than the screen: a wide table scrolls inside its card
    const tooWide = () => page.locator('main').last().evaluate((el) => el.scrollWidth - document.documentElement.clientWidth);
    expect(await tooWide()).toBeLessThanOrEqual(0);
    await page.getByRole('tab', { name: 'Pipeline' }).click();
    await expect(page.getByText('Nobody at this stage.')).toBeVisible();
    await page.getByRole('button', { name: /Booked/ }).click();
    await expect(page.getByRole('cell', { name: 'Maria Lopez' })).toBeVisible();
    expect(await tooWide()).toBeLessThanOrEqual(0);
    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.getByRole('button', { name: 'Review duplicates' }).click();
    await expect(page.getByLabel(/duplicates/i)).toBeChecked();
    await expect(page.getByRole('tab', { name: 'Prospects' })).toBeFocused();
    await page.getByRole('tab', { name: 'Overview' }).click();
    await page.getByRole('button', { name: 'Open Assignments' }).click();
    await expect(page.getByRole('heading', { name: /^Plan for / })).toBeVisible({ timeout: 30_000 });
  });

  // The same for the two reports
  test('Associates and Conversions: the week, past days and what became of each booking', async ({ page }) => {
    const ada = { person: 'a1', name: 'Ada Obi', codes: ['1D-W1-AO', '2D-W1-AO'], doors: 212, prospects: 31, prospectsBooked: 4, prospectsOpen: 28, bookings: 6, paid: 3, cardPaid: 0, commission: 95, adjustment: 10, owedAfter: 0 };
    await page.route('**/api/sales/associates**', (route) =>
      route.fulfill({
        json: route.request().url().includes('history=')
          ? { days: [{ id: 'd1', date: '2026-12-22', territory: 'Plano', neighbourhood: 'Willow Bend', target_doors: 60, target_prospects: 10, target_bookings: 3, doors: 48 }] }
          : { week: '2026-12-21', weekEnd: '2026-12-27', thisWeek: '2026-12-21', associates: [ada], testLeftOut: 2 },
      })
    );
    await page.route('**/api/sales/conversions**', (route) =>
      route.fulfill({
        json: {
          days: 30, counts: { delivered_paid: 1, booked: 1 }, limited: false, testLeftOut: 0,
          sales: [
            { id: 'o1', name: 'Maria Lopez', from_prospect: true, associate: 'Ada Obi', code: '1D-W1-AO', booked_on: '2026-12-22', pickup_date: '2026-12-23', status: 'delivered_paid' },
            { id: 'o2', name: 'Sam', from_prospect: false, associate: 'Bo Chen', code: '1D-W1-BC', booked_on: '2026-12-21', pickup_date: '2026-12-22', status: 'booked' },
          ],
        },
      })
    );
    await signInAs(page, 'admin');
    await page.goto('/mission-control/sales');
    await page.getByRole('tab', { name: 'Associates' }).click({ timeout: 30_000 });
    await expect(page.getByRole('cell', { name: '14% (4 of 28)' })).toBeVisible();
    await expect(page.getByText(/2 field-test records are left out/)).toBeVisible();
    await page.getByRole('button', { name: 'Past assignments of Ada Obi' }).click();
    await expect(page.getByRole('cell', { name: 'Willow Bend, Plano', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next week' })).toBeDisabled();
    await page.getByRole('tab', { name: 'Conversions' }).click();
    await expect(page.getByText('Booked: 1 · Delivered and paid: 1')).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Maria Lopez Prospect' })).toBeVisible();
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
