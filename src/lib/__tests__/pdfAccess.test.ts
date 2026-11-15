import { readFileSync } from 'node:fs';
import { PDFDocument } from '@cantoo/pdf-lib';
import { afterEach, describe, expect, it } from 'vitest';
import { preparePdfForTools } from '../pdfAccess';
import { subscribeToPasswordRequests, type PasswordRequest } from '../passwordPrompt';
import { protectPdfBuffer } from '../pdfSuiteEngine';
import { generateSamplePdfBytes } from '../samplePdfGenerator';

function fixture(name: string): ArrayBuffer {
  return new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url))).slice()
    .buffer as ArrayBuffer;
}

let unsubscribe: (() => void) | undefined;
afterEach(() => unsubscribe?.());

describe('preparePdfForTools', () => {
  it('passes unencrypted PDFs through untouched', async () => {
    const sample = (await generateSamplePdfBytes()).slice().buffer as ArrayBuffer;
    const prepared = await preparePdfForTools(sample, 'plain.pdf');
    expect(prepared.buffer).toBe(sample);
    expect(prepared.wasEncrypted).toBe(false);
  });

  it('silently decrypts permission-only encrypted PDFs', async () => {
    const shielded = await protectPdfBuffer(await generateSamplePdfBytes(), {
      userPassword: 'owner-only',
      allowPrinting: false,
      allowCopying: false,
      scrubMetadata: false,
      mode: 'metadata-shield',
    });
    const prepared = await preparePdfForTools(shielded.slice().buffer as ArrayBuffer, 'shield.pdf');
    expect(prepared.wasEncrypted).toBe(true);
    expect((await PDFDocument.load(prepared.buffer)).isEncrypted).toBe(false);
  });

  it('asks for the password, retries after a wrong one, and decrypts', async () => {
    const seen: Array<Pick<PasswordRequest, 'fileName' | 'retry'>> = [];
    unsubscribe = subscribeToPasswordRequests((request) => {
      if (!request) return;
      seen.push({ fileName: request.fileName, retry: request.retry });
      queueMicrotask(() => request.resolve(request.retry ? 'user1' : 'wrong'));
    });
    const prepared = await preparePdfForTools(fixture('aes-256-objstm.pdf'), 'locked.pdf');
    expect(seen).toEqual([
      { fileName: 'locked.pdf', retry: false },
      { fileName: 'locked.pdf', retry: true },
    ]);
    const doc = await PDFDocument.load(prepared.buffer);
    expect(doc.isEncrypted).toBe(false);
    expect(doc.getTitle()).toBe('Encrypted Fixture');
  });

  it('throws a clear error when the user cancels', async () => {
    unsubscribe = subscribeToPasswordRequests((request) => {
      if (request) queueMicrotask(() => request.resolve(null));
    });
    await expect(preparePdfForTools(fixture('rc4-128-objstm.pdf'), 'locked.pdf')).rejects.toThrow(
      /password-protected/,
    );
  });
});
