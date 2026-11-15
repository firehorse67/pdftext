/**
 * Shared definitions for running the PDF engines in a Web Worker (see engineClient.ts and
 * workers/pdfEngine.worker.ts). Only type imports here, so the main bundle doesn't pull the
 * engines in.
 */
import type * as organize from './pdfOrganizeEngine';
import type * as suite from './pdfSuiteEngine';
import type * as text from './pdfToTextEngine';

/** Async, DOM-free engine functions that run off the main thread. */
export const ORGANIZE_FUNCTIONS = [
  'getPdfPageCount',
  'mergePdfBuffers',
  'splitPdfBuffer',
  'rotatePdfPages',
  'rearrangePdfPages',
] as const;

export const SUITE_FUNCTIONS = [
  'addPageNumbersToPdf',
  'compressPdfBuffer',
  'imagesToPdfBuffer',
  'applyWatermarkToPdf',
  'removeWatermarkFromPdf',
  'signPdfBuffer',
  'protectPdfBuffer',
  'inspectPdfSecurity',
  'looksEncrypted',
  'unlockPdfBuffer',
  'redactPdfBuffer',
  'inspectPdfFormFields',
  'editPdfBuffer',
  'extractPdfNotes',
  'savePdfWithNotes',
  'inspectDigitalSignatures',
] as const;

export const TEXT_FUNCTIONS = ['extractDocumentLayout'] as const;

export type EngineApi = Pick<typeof organize, (typeof ORGANIZE_FUNCTIONS)[number]> &
  Pick<typeof suite, (typeof SUITE_FUNCTIONS)[number]> &
  Pick<typeof text, (typeof TEXT_FUNCTIONS)[number]>;

export type EngineFunctionName = keyof EngineApi;

/** A function argument (e.g. a progress callback) replaced by a marker for postMessage. */
export interface CallbackMarker {
  __engineCallback: number;
}

/**
 * A PDF buffer argument. The first time a buffer is used its bytes travel with the marker
 * and the worker keeps them; later calls send only the id.
 */
export interface BufferMarker {
  __engineBuffer: number;
  /** Present when the worker doesn't have this buffer yet. */
  bytes?: ArrayBuffer;
  /** Whether the engine function was given a Uint8Array (true) or an ArrayBuffer (false). */
  view: boolean;
}

export type EngineRequest =
  | { type: 'call'; id: number; name: EngineFunctionName; args: unknown[] }
  | { type: 'release'; buffers: number[] }
  /** Give the worker a buffer's bytes via its source File/Blob, which costs no main-thread copy. */
  | { type: 'prime'; buffer: number; source: Blob };

export type EngineResponse =
  | { id: number; type: 'result'; result: unknown }
  | { id: number; type: 'error'; message: string }
  | { id: number; type: 'callback'; callback: number; args: unknown[] }
  /** The worker had dropped a buffer this call referenced; resend it with bytes. */
  | { id: number; type: 'buffer-missing'; buffer: number }
  /** The worker dropped these buffers from its cache. */
  | { type: 'evicted'; buffers: number[] };

export function isBufferMarker(value: unknown): value is BufferMarker {
  return typeof value === 'object' && value !== null && '__engineBuffer' in value;
}

export function isCallbackMarker(value: unknown): value is CallbackMarker {
  return typeof value === 'object' && value !== null && '__engineCallback' in value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Maps every function in `args` (top level or one level inside a plain options object)
 * through `mapFn`, leaving everything else untouched. Used in both directions.
 */
export function mapArgFunctions(
  args: unknown[],
  test: (value: unknown) => boolean,
  mapFn: (value: unknown) => unknown,
): unknown[] {
  return args.map((arg) => {
    if (test(arg)) return mapFn(arg);
    if (isPlainObject(arg)) {
      const copy: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(arg))
        copy[key] = test(value) ? mapFn(value) : value;
      return copy;
    }
    return arg;
  });
}

/** Collects the ArrayBuffers inside a result so they can be transferred rather than copied. */
export function collectTransferables(
  value: unknown,
  found = new Set<ArrayBuffer>(),
  depth = 0,
): ArrayBuffer[] {
  if (depth > 4 || value === null || typeof value !== 'object') return Array.from(found);
  if (value instanceof ArrayBuffer) {
    found.add(value);
  } else if (ArrayBuffer.isView(value)) {
    if (value.buffer instanceof ArrayBuffer) found.add(value.buffer);
  } else if (Array.isArray(value)) {
    for (const item of value) collectTransferables(item, found, depth + 1);
  } else if (isPlainObject(value)) {
    for (const item of Object.values(value)) collectTransferables(item, found, depth + 1);
  }
  return Array.from(found);
}
