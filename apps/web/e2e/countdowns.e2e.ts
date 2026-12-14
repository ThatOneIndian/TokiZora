import { expect, test } from '@playwright/test';
import { fixedEvent, openApp } from './fixtures';

const allDay = (id: string, title: string, from: string, to: string, extra: Record<string, unknown> = {}) => ({
  ...fixedEvent(id, title, '', ''),
  timeMode: { kind: 'allDay' as const, startDate: from, endDate: to },
  ...extra,
});

const snapshot = {
  version: 1,
  items: [
    { ...allDay('kyoto', 'Kyoto', '2026-12-20', '2026-12-23'), kind: 'context' },
    allDay('birthday', 'Mika birthday', '2026-12-09', '2026-12-09', { countdown: true }),
    allDay('quiet', 'Quiet day', '2026-12-10', '2026-12-10'),
  ],
};

test('The nearest things are counted down to, and a press opens them', async ({ page }, info) => {
  await openApp(page, { snapshot, preferences: { tbdDrawerOpen: false, viewMode: 'day' } });
  const wide = (page.viewportSize()?.width ?? 0) >= 1000;
  const line = page.getByTestId(wide ? 'countdown-bar' : 'countdown-row');
  await expect(line).toContainText('Mika birthday');
  await expect(line).toContainText('tomorrow');
  await expect(line).not.toContainText('Quiet day');
  if (wide) {
    await expect(line).toContainText('Kyoto');
    await expect(line).toContainText('in 12 days');
    await line.getByRole('button', { name: /Kyoto/ }).click();
    const sheet = page.getByTestId('trip-sheet');
    await expect(sheet).toContainText('in 12 days');
  } else {
    await line.getByRole('button', { name: /Mika birthday/ }).click();
    await expect(page.getByPlaceholder(/title/i).first()).toHaveValue('Mika birthday');
  }
  await page.screenshot({ path: info.outputPath('countdown.png') });
});

test('Turning the switch off in the form takes an item off the line', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { tbdDrawerOpen: false, viewMode: 'day' } });
  const wide = (page.viewportSize()?.width ?? 0) >= 1000;
  const line = page.getByTestId(wide ? 'countdown-bar' : 'countdown-row');
  await line.getByRole('button', { name: /Mika birthday/ }).click();
  const toggle = page.getByTestId('toggle-countdown');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(line).not.toContainText('Mika birthday');
});
