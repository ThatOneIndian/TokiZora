import type { IcsExport } from '../bridge';

/** Hands the file to the browser as a download; returns its name. */
export function downloadIcs({ fileName, text }: IcsExport): string {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Safari reads the address after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return fileName;
}
