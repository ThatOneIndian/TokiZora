import { isTauriRuntime } from '../bridge';
import { desktopShell } from '../desktop/shell';
import { downloadFile } from './icsExport';

/** Saves a text file: a download in the browser, the Downloads folder on the Mac. Returns the name it got. */
export async function saveTextFile(file: { fileName: string; text: string }): Promise<string> {
  if (isTauriRuntime()) {
    return desktopShell.saveIcs(file);
  }
  const type = file.fileName.endsWith('.md') ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  return downloadFile(file, type);
}
