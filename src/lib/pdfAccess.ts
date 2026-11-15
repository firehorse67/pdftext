/**
 * Turns a PDF the user opened into one every tool can work with. Password-protected files
 * (and permission-only encrypted ones) are decrypted into an in-memory copy, asking for the
 * password when one is needed. Unencrypted files pass through untouched.
 */
import { mayBeEncrypted } from './encryptionScan';
import {
  inspectPdfSecurity,
  looksEncrypted,
  primePdfBuffer,
  unlockPdfBuffer,
} from './engineClient';
import { requestPdfPassword } from './passwordPrompt';

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? (bytes.buffer as ArrayBuffer)
    : (bytes.slice().buffer as ArrayBuffer);
}

export interface PreparedPdf {
  buffer: ArrayBuffer;
  /** The file was encrypted; `buffer` is a decrypted copy. */
  wasEncrypted: boolean;
}

/**
 * Returns a decrypted copy of an encrypted PDF (prompting for its password if needed), or the
 * original buffer. Pass the File/Blob the buffer was read from as `source`: the engine worker
 * then reads the bytes itself and runs the encryption check, with no main-thread copy or scan.
 * Throws if the user cancels the password prompt.
 */
export async function preparePdfForTools(
  buffer: ArrayBuffer,
  fileName: string,
  source?: Blob,
): Promise<PreparedPdf> {
  if (source) primePdfBuffer(buffer, source);
  const encrypted = source ? await looksEncrypted(buffer) : mayBeEncrypted(new Uint8Array(buffer));
  if (!encrypted) return { buffer, wasEncrypted: false };

  const security = await inspectPdfSecurity(buffer);
  if (!security.encryptionLabel) return { buffer, wasEncrypted: false };

  if (!security.isPdfTextLocked) {
    // Permission-only encryption: opens without a password, but tools still need it decrypted.
    return { buffer: toExactArrayBuffer(await unlockPdfBuffer(buffer, '')), wasEncrypted: true };
  }

  let retry = false;
  for (;;) {
    const password = await requestPdfPassword(fileName, retry);
    if (password === null) {
      throw new Error(`“${fileName}” is password-protected. Enter its password to open it.`);
    }
    try {
      return {
        buffer: toExactArrayBuffer(await unlockPdfBuffer(buffer, password)),
        wasEncrypted: true,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (!/invalid password|requires a password/i.test(message)) throw err;
      retry = true;
    }
  }
}
