import { expect, test, type Page } from '@playwright/test';
import { openApp } from './fixtures';

// Dragging a file from the desktop onto the window imports it (HTML5 drag and drop, files only).

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Example//Export//EN',
  'BEGIN:VEVENT',
  'UID:e2e-drop-ramen@example.com',
  'DTSTAMP:20261201T000000Z',
  'DTSTART:20261208T120000Z',
  'DTEND:20261208T130000Z',
  'SUMMARY:Ramen with Aiko',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');

/** Fires the drag events a file dragged in from the desktop fires, with that file on them. */
async function dragFile(page: Page, name: string, text: string, steps: Array<'dragenter' | 'dragover' | 'dragleave' | 'drop'>) {
  const transfer = await page.evaluateHandle(
    ([fileName, body]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([body], fileName, { type: fileName.endsWith('.ics') ? 'text/calendar' : 'text/plain' }));
      return dt;
    },
    [name, text] as const,
  );
  for (const type of steps) {
    await page.dispatchEvent('body', type, { dataTransfer: transfer });
  }
}

test('dropping an .ics file shows the drop hint, then imports it with Undo', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [] } });
  await dragFile(page, 'friends.ics', ICS, ['dragenter', 'dragover']);
  await expect(page.getByText('Drop to import')).toBeVisible();

  await dragFile(page, 'friends.ics', ICS, ['drop']);
  await expect(page.getByText('Drop to import')).toBeHidden();
  const sheet = page.getByTestId('import-result-sheet');
  await expect(sheet).toContainText('friends.ics');
  await expect(page.getByRole('button', { name: /Ramen with Aiko/ }).first()).toBeAttached();

  await page.getByTestId('import-undo').click();
  await expect(page.getByRole('button', { name: /Ramen with Aiko/ })).toHaveCount(0);
});

test('dragging a file away again hides the hint and imports nothing', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [] } });
  await dragFile(page, 'friends.ics', ICS, ['dragenter', 'dragover']);
  await expect(page.getByText('Drop to import')).toBeVisible();
  await dragFile(page, 'friends.ics', ICS, ['dragleave']);
  await expect(page.getByText('Drop to import')).toBeHidden();
  await expect(page.getByTestId('import-result-sheet')).toHaveCount(0);
});

test('a file that is not an .ics is refused with a reason and changes nothing', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [] } });
  await dragFile(page, 'notes.txt', 'hello', ['dragenter', 'dragover', 'drop']);
  await expect(page.getByText("Couldn't read that file")).toBeVisible();
  await expect(page.getByText('It does not look like an iCalendar (.ics) export.', { exact: false })).toBeVisible();
  await expect(page.getByTestId('import-result-sheet')).toHaveCount(0);
});
