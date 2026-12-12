/**
 * Sharing results through the device's share sheet (the Web Share API). On an iPad it offers
 * Save to Files, AirDrop, Mail and other apps; on Android, Drive, Gmail, Files and so on.
 * Browsers only open the share sheet straight after a tap, so sharing always starts from a
 * button the person taps, never after a long task finishes.
 */
import { triggerBlobDownload } from './pdfThumbnails';

export interface ShareableFile {
  /** The file's contents, or a function that makes them when the file is shared. */
  bytes: Uint8Array | (() => Uint8Array);
  fileName: string;
  /** Defaults to PDF. */
  mimeType?: string;
}

type ShareNavigator = Pick<Navigator, 'canShare' | 'share'>;

/**
 * The type to share a file as. Android's Chrome only shares some types: text/plain is
 * allowed but text/markdown isn't, so all text is shared as plain text. The file name keeps
 * its .md or .txt ending.
 */
export function shareTypeOf(mimeType = 'application/pdf'): string {
  const base = mimeType.split(';')[0].trim().toLowerCase();
  return base.startsWith('text/') ? 'text/plain' : base;
}

function toFile(file: ShareableFile, withContents: boolean): File {
  const contents = !withContents
    ? []
    : [new Uint8Array(typeof file.bytes === 'function' ? file.bytes() : file.bytes)];
  return new File(contents, file.fileName, { type: shareTypeOf(file.mimeType) });
}

function shareNavigator(): ShareNavigator | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator;
}

/**
 * Whether this browser can share these files. Checked with empty stand-ins, which is cheap:
 * browsers decide by type and number, not contents. Linux desktop browsers can't share files,
 * and zip archives can't be shared on Android.
 */
export function canShareFiles(
  files: ShareableFile[],
  nav: ShareNavigator | undefined = shareNavigator(),
): boolean {
  if (files.length === 0 || typeof nav?.canShare !== 'function' || typeof File === 'undefined') {
    return false;
  }
  try {
    return nav.canShare({ files: files.map((file) => toFile(file, false)) });
  } catch {
    return false;
  }
}

/**
 * Opens the share sheet with the files. Returns 'cancelled' if the person closes it without
 * choosing anything. If sharing fails for any other reason, the files are downloaded instead,
 * so the result is never lost.
 */
export async function shareFiles(
  files: ShareableFile[],
  nav: ShareNavigator | undefined = shareNavigator(),
  download: typeof triggerBlobDownload = triggerBlobDownload,
): Promise<'shared' | 'cancelled' | 'downloaded'> {
  const prepared = files.map((file) => toFile(file, true));
  try {
    if (!nav) throw new Error('Sharing is not available.');
    await nav.share({ files: prepared });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
    for (const [i, file] of files.entries()) {
      download(new Uint8Array(await prepared[i].arrayBuffer()), file.fileName, file.mimeType);
    }
    return 'downloaded';
  }
}
