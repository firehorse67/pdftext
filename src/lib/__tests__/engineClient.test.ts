import { describe, expect, it } from 'vitest';
import {
  getPdfPageCount,
  extractDocumentLayout,
  protectPdfBuffer,
  unlockPdfBuffer,
} from '../engineClient';
import { collectTransferables, isCallbackMarker, mapArgFunctions } from '../engineProtocol';
import { generateSamplePdfBytes } from '../samplePdfGenerator';

describe('engineClient', () => {
  it('falls back to running engines in-thread where Web Workers are unavailable', async () => {
    expect(typeof Worker).toBe('undefined');
    const sample = await generateSamplePdfBytes();
    expect(await getPdfPageCount(sample)).toBe(2);

    const progress: number[] = [];
    const layout = await extractDocumentLayout(sample.slice().buffer as ArrayBuffer, (page) =>
      progress.push(page),
    );
    expect(layout.totalPages).toBe(2);
    expect(progress).toEqual([1, 2]);

    const locked = await protectPdfBuffer(sample, {
      userPassword: 'pw',
      allowPrinting: true,
      allowCopying: true,
      scrubMetadata: false,
    });
    expect(await getPdfPageCount(await unlockPdfBuffer(locked, 'pw'))).toBe(2);
  });
});

describe('engineProtocol', () => {
  it('swaps callbacks for markers at the top level and inside plain option objects', () => {
    const onProgress = () => undefined;
    const buffer = new Uint8Array([1, 2, 3]);
    const encoded = mapArgFunctions(
      [buffer, onProgress, { quality: 0.5, onProgress }],
      (value) => typeof value === 'function',
      () => ({ __engineCallback: 7 }),
    );
    expect(encoded[0]).toBe(buffer);
    expect(isCallbackMarker(encoded[1])).toBe(true);
    expect(encoded[2]).toEqual({ quality: 0.5, onProgress: { __engineCallback: 7 } });

    const decoded = mapArgFunctions(encoded, isCallbackMarker, () => onProgress);
    expect(decoded[1]).toBe(onProgress);
    expect((decoded[2] as { onProgress: unknown }).onProgress).toBe(onProgress);
  });

  it('collects result buffers for transfer without duplicates', () => {
    const shared = new Uint8Array(8);
    const transfer = collectTransferables({
      bytes: shared,
      files: [{ data: shared }, { data: new Uint8Array(4) }],
      count: 3,
    });
    expect(transfer).toHaveLength(2);
    expect(transfer).toContain(shared.buffer);
  });
});
