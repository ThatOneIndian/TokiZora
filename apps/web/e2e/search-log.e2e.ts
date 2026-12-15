import { expect, test } from '@playwright/test';
import { fixedEvent, openApp } from './fixtures';

test('Search says when you last did something, then what is coming, and opens a note on its day', async ({ page }) => {
  await openApp(page, {
    snapshot: {
      version: 1,
      items: [
        fixedEvent('d1', 'Dentist', '2026-08-12T09:00:00Z', '2026-08-12T10:00:00Z'),
        fixedEvent('d2', 'Dentist', '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z'),
        { ...fixedEvent('t', 'Dentist floss', '', ''), kind: 'task', timeMode: { kind: 'unscheduled' } },
      ],
      dayNotes: [{ id: 'n1', date: '2026-10-02', text: 'Oil change, 82,000 km' }],
    },
    preferences: { viewMode: 'month', tbdDrawerOpen: false },
  });
  await page.keyboard.press('/');
  const panel = page.getByTestId('search-panel');
  await page.getByTestId('search-input').fill('dentist');
  await expect(panel.getByText('Last time', { exact: true })).toBeVisible();
  await expect(panel.getByText('Coming up', { exact: true })).toBeVisible();
  await expect(panel.getByText('Open', { exact: true })).toBeVisible();
  await expect(panel.getByTestId('search-lead')).toContainText(/months ago\s+Aug 12/);

  await page.getByTestId('search-input').fill('oil change');
  await expect(panel.getByText('Coming up', { exact: true })).toHaveCount(0);
  await panel.getByTestId('search-hit').click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Day view' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('day-notes')).toContainText('Oil change, 82,000 km');
});
