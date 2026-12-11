/// <reference lib="webworker" />
/**
 * Runs the pure PDF engines (pdf-lib work and text extraction) off the main thread so large
 * PDFs don't freeze the window. Called through src/lib/engineClient.ts.
 */
import {
  collectTransferables,
  isBufferMarker,
  isCallbackMarker,
  mapArgFunctions,
  ORGANIZE_FUNCTIONS,
  SUITE_FUNCTIONS,
  TEXT_FUNCTIONS,
  type BufferMarker,
  type EngineRequest,
  type EngineResponse,
} from '../lib/engineProtocol';
import * as organize from '../lib/pdfOrganizeEngine';
import * as suite from '../lib/pdfSuiteEngine';
import * as text from '../lib/pdfToTextEngine';

declare const self: DedicatedWorkerGlobalScope;

type AnyFunction = (...args: unknown[]) => unknown;
const engines: Record<string, unknown> = { ...organize, ...suite, ...text };
const handlers = new Map<string, AnyFunction>();
for (const name of [...ORGANIZE_FUNCTIONS, ...SUITE_FUNCTIONS, ...TEXT_FUNCTIONS]) {
  handlers.set(name, engines[name] as AnyFunction);
}

function post(message: EngineResponse, transfer: Transferable[] = []) {
  self.postMessage(message, transfer);
}

// PDFs the page has already sent, so repeat calls on the same file don't copy it across again.
// Engine functions never modify their input buffers. Least recently used entries are dropped
// beyond these limits, and the page releases a buffer once it no longer holds it.
const MAX_CACHED_BUFFERS = 4;
const MAX_CACHED_BYTES = (isLowMemoryDevice() ? 192 : 768) * 1024 * 1024;

/**
 * Tablets and phones close a page that uses too much memory, so they keep fewer PDFs. Safari
 * doesn't report device memory, and iPads say they are Macs, so Safari always counts as low
 * memory; on a Mac, that only means a large PDF is sometimes copied across again.
 */
function isLowMemoryDevice(): boolean {
  const nav = self.navigator as (Navigator & { deviceMemory?: number }) | undefined;
  const agent = nav?.userAgent ?? '';
  const isSafari = /Safari\//.test(agent) && !/Chrome\/|Chromium\/|Edg\//.test(agent);
  return isSafari || /Android|iPhone|iPad|Mobile/.test(agent) || (nav?.deviceMemory ?? 8) <= 4;
}

const bufferCache = new Map<number, ArrayBuffer>();
// Buffers being read from a File/Blob the page primed us with.
const primingBuffers = new Map<number, Promise<ArrayBuffer>>();

class MissingBufferError extends Error {
  constructor(readonly bufferId: number) {
    super(`PDF buffer ${bufferId} is no longer cached`);
  }
}

function cacheBuffer(id: number, bytes: ArrayBuffer) {
  bufferCache.delete(id);
  bufferCache.set(id, bytes);
  const evicted: number[] = [];
  let total = 0;
  for (const buffer of bufferCache.values()) total += buffer.byteLength;
  for (const [oldId, buffer] of bufferCache) {
    if (bufferCache.size <= MAX_CACHED_BUFFERS && total <= MAX_CACHED_BYTES) break;
    if (oldId === id) continue;
    bufferCache.delete(oldId);
    total -= buffer.byteLength;
    evicted.push(oldId);
  }
  if (evicted.length > 0) post({ type: 'evicted', buffers: evicted });
}

async function resolveBuffer(marker: BufferMarker): Promise<ArrayBuffer | Uint8Array> {
  let bytes = marker.bytes;
  if (bytes) {
    cacheBuffer(marker.__engineBuffer, bytes);
  } else {
    bytes =
      bufferCache.get(marker.__engineBuffer) ?? (await primingBuffers.get(marker.__engineBuffer));
    if (!bytes) throw new MissingBufferError(marker.__engineBuffer);
    bufferCache.delete(marker.__engineBuffer); // move to most recently used
    bufferCache.set(marker.__engineBuffer, bytes);
  }
  return marker.view ? new Uint8Array(bytes) : bytes;
}

/** Replaces buffer markers at the top level or inside a top-level array (e.g. Merge). */
function resolveBuffers(args: unknown[]): Promise<unknown[]> {
  return Promise.all(
    args.map((arg) => {
      if (isBufferMarker(arg)) return resolveBuffer(arg);
      if (Array.isArray(arg))
        return Promise.all(arg.map((item) => (isBufferMarker(item) ? resolveBuffer(item) : item)));
      return arg;
    }),
  );
}

self.onmessage = async (event: MessageEvent<EngineRequest>) => {
  const request = event.data;
  if (request.type === 'release') {
    for (const id of request.buffers) bufferCache.delete(id);
    return;
  }
  if (request.type === 'prime') {
    const reading = request.source.arrayBuffer().then((bytes) => {
      if (primingBuffers.get(request.buffer) === reading) {
        primingBuffers.delete(request.buffer);
        cacheBuffer(request.buffer, bytes);
      }
      return bytes;
    });
    primingBuffers.set(request.buffer, reading);
    return;
  }
  const { id, name, args } = request;
  const handler = handlers.get(name);
  if (!handler) {
    post({ id, type: 'error', message: `Unknown PDF engine function: ${name}` });
    return;
  }

  let callArgs: unknown[];
  try {
    callArgs = await resolveBuffers(args);
  } catch (err) {
    if (err instanceof MissingBufferError) {
      post({ id, type: 'buffer-missing', buffer: err.bufferId });
      return;
    }
    throw err;
  }

  // Progress callbacks arrive as markers; turn them back into functions that message home.
  const revivedArgs = mapArgFunctions(callArgs, isCallbackMarker, (marker) => {
    const callback = (marker as { __engineCallback: number }).__engineCallback;
    return (...callbackArgs: unknown[]) =>
      post({ id, type: 'callback', callback, args: callbackArgs });
  });

  try {
    const result = await handler(...revivedArgs);
    // Never transfer a cached input buffer back (an engine could return its input unchanged).
    const cached = new Set(bufferCache.values());
    const transfer = collectTransferables(result).filter((buffer) => !cached.has(buffer));
    post({ id, type: 'result', result }, transfer);
  } catch (err) {
    post({ id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
