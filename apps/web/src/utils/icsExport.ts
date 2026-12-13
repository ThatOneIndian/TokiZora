import type { IcsExport } from '../bridge';

/** Hands a file to the browser as a download; returns its name. */
export function downloadFile({ fileName, text }: { fileName: string; text: string }, type: string): string {
  const url = URL.createObjectURL(new Blob([text], { type }));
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

export const downloadIcs = (file: IcsExport): string => downloadFile(file, 'text/calendar;charset=utf-8');
