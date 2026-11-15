import { describe, expect, it } from 'vitest';
import type { EngineRequest, EngineResponse } from '../engineProtocol';
import { generateSamplePdfBytes } from '../samplePdfGenerator';

/**
 * Runs the real worker module (src/workers/pdfEngine.worker.ts) in this thread behind a
 * stand-in Worker that copies messages with structuredClone, as postMessage does, so the
 * client's buffer caching protocol can be tested without a browser. (pdf.js-based functions
 * are left out: with a stand-in global `self` under Node, pdf.js takes its browser code path.
 * Progress callbacks are covered in engineClient.test.ts and in the browser.)
 */
const sentToWorker: EngineRequest[] = [];
let workerSide: { onmessage: ((event: { data: unknown }) => unknown) | null };

class InProcessWorker {
  static instance: InProcessWorker;
  onmessage: ((event: { data: EngineResponse }) => void) | null = null;
  onerror: unknown = null;
  onmessageerror: unknown = null;
  constructor() {
    InProcessWorker.instance = this;
  }
  postMessage(message: EngineRequest) {
    sentToWorker.push(message);
    const copy = structuredClone(message);
    queueMicrotask(() => void workerSide.onmessage?.({ data: copy }));
  }
  terminate() {}
}

workerSide = {
  onmessage: null,
  postMessage(message: EngineResponse) {
    const copy = structuredClone(message);
    queueMicrotask(() => InProcessWorker.instance.onmessage?.({ data: copy }));
  },
} as typeof workerSide;
Object.assign(globalThis, { self: workerSide, Worker: InProcessWorker });
await import('../../workers/pdfEngine.worker');
const client = await import('../engineClient');

type CallRequest = Extract<EngineRequest, { type: 'call' }>;
function lastCall(): CallRequest {
  const calls = sentToWorker.filter((m): m is CallRequest => m.type === 'call');
  return calls[calls.length - 1];
}
function firstArgHasBytes(call: CallRequest): boolean {
  return 'bytes' in (call.args[0] as object);
}
async function samplePdf(): Promise<ArrayBuffer> {
  return (await generateSamplePdfBytes()).slice().buffer as ArrayBuffer;
}

describe('engine worker buffer cache', () => {
  it('sends a buffer once, then refers to it by id', async () => {
    const pdf = await samplePdf();
    expect(await client.getPdfPageCount(pdf)).toBe(2);
    expect(firstArgHasBytes(lastCall())).toBe(true);
    expect(await client.getPdfPageCount(pdf)).toBe(2);
    expect(firstArgHasBytes(lastCall())).toBe(false);
    const security = await client.inspectPdfSecurity(pdf);
    expect(firstArgHasBytes(lastCall())).toBe(false);
    expect(security.isEncryptedOrRestricted).toBe(false);
  });

  it('caches Uint8Array arguments and buffers inside arrays (Merge)', async () => {
    const a = new Uint8Array(await samplePdf());
    const b = new Uint8Array(await samplePdf());
    const merged = await client.mergePdfBuffers([a, b]);
    expect(await client.getPdfPageCount(merged)).toBe(4);
    await client.mergePdfBuffers([a, b]);
    const markers = lastCall().args[0] as object[];
    expect(markers.every((marker) => !('bytes' in marker))).toBe(true);
  });

  it('resends bytes after the worker evicts a buffer', async () => {
    const first = await samplePdf();
    await client.getPdfPageCount(first);
    for (let i = 0; i < 4; i++) await client.getPdfPageCount(await samplePdf()); // over the limit
    expect(await client.getPdfPageCount(first)).toBe(2);
    expect(firstArgHasBytes(lastCall())).toBe(true);
  });

  it('recovers when the worker no longer has a buffer the page thinks it holds', async () => {
    const pdf = await samplePdf();
    await client.getPdfPageCount(pdf);
    const id = (lastCall().args[0] as { __engineBuffer: number }).__engineBuffer;
    // Drop it behind the client's back.
    await workerSide.onmessage?.({ data: { type: 'release', buffers: [id] } });
    expect(await client.getPdfPageCount(pdf)).toBe(2);
    const calls = sentToWorker.filter((m): m is CallRequest => m.type === 'call').slice(-2);
    expect(firstArgHasBytes(calls[0])).toBe(false); // reference only: worker reports it missing
    expect(firstArgHasBytes(calls[1])).toBe(true); // resent with bytes
  });

  it('primes the worker from the source Blob, so even the first call sends no bytes', async () => {
    const pdf = await samplePdf();
    client.primePdfBuffer(pdf, new Blob([pdf]));
    expect(sentToWorker[sentToWorker.length - 1].type).toBe('prime');
    expect(await client.looksEncrypted(pdf)).toBe(false);
    expect(firstArgHasBytes(lastCall())).toBe(false);
    expect(await client.getPdfPageCount(pdf)).toBe(2);
    expect(firstArgHasBytes(lastCall())).toBe(false);
  });

  it('still reports engine errors', async () => {
    await expect(client.getPdfPageCount(new Uint8Array([1, 2, 3]))).rejects.toThrow(/PDF/i);
  });
});
