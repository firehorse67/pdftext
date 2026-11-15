/**
 * Main-thread access to the PDF engines. Each export has the same signature as the engine
 * function it wraps, but the work runs in a Web Worker so the UI stays responsive on large
 * PDFs. Results are transferred back without copying.
 *
 * PDF buffers cross to the worker once: the worker keeps them, and later calls on the same
 * buffer send only a reference, so a large file isn't copied again on every operation. The
 * worker drops buffers the page has let go of (and least recently used ones beyond its limits).
 *
 * Falls back to running in-thread where Workers aren't available, or if arguments can't be
 * sent to the worker.
 */
import {
  mapArgFunctions,
  ORGANIZE_FUNCTIONS,
  SUITE_FUNCTIONS,
  type BufferMarker,
  type EngineApi,
  type EngineFunctionName,
  type EngineRequest,
  type EngineResponse,
} from './engineProtocol';

interface PendingCall {
  name: EngineFunctionName;
  /** Original arguments, kept so a call can be resent if the worker lost a buffer. */
  args: unknown[];
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  callbacks: Map<number, (...args: unknown[]) => unknown>;
}

const pending = new Map<number, PendingCall>();
let nextId = 1;
let worker: Worker | null = null;

// Buffer ids, and which of them the worker currently holds.
const bufferIds = new WeakMap<ArrayBuffer, number>();
let nextBufferId = 1;
const heldByWorker = new Set<number>();
const releaseQueue: number[] = [];
let releaseScheduled = false;
const bufferRegistry =
  typeof FinalizationRegistry === 'undefined'
    ? null
    : new FinalizationRegistry<number>((id) => {
        if (!heldByWorker.delete(id)) return;
        releaseQueue.push(id);
        if (releaseScheduled) return;
        releaseScheduled = true;
        setTimeout(() => {
          releaseScheduled = false;
          const buffers = releaseQueue.splice(0);
          if (worker && buffers.length > 0) send(worker, { type: 'release', buffers });
        }, 0);
      });

function send(target: Worker, message: EngineRequest, transfer: Transferable[] = []) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage has no target origin
  target.postMessage(message, transfer);
}

function failAll(message: string) {
  for (const call of pending.values()) call.reject(new Error(message));
  pending.clear();
}

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('../workers/pdfEngine.worker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    return null;
  }
  heldByWorker.clear();
  worker.onmessage = (event: MessageEvent<EngineResponse>) => {
    const message = event.data;
    if (message.type === 'evicted') {
      for (const id of message.buffers) heldByWorker.delete(id);
      return;
    }
    const call = pending.get(message.id);
    if (!call) return;
    if (message.type === 'callback') {
      call.callbacks.get(message.callback)?.(...message.args);
    } else if (message.type === 'buffer-missing') {
      heldByWorker.delete(message.buffer);
      pending.delete(message.id);
      postCall(message.id, call);
    } else if (message.type === 'result') {
      pending.delete(message.id);
      call.resolve(message.result);
    } else {
      pending.delete(message.id);
      call.reject(new Error(message.message));
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    failAll(
      `The PDF engine stopped unexpectedly${event.message ? `: ${event.message}` : ''}. Please try again.`,
    );
    worker?.terminate();
    worker = null;
    heldByWorker.clear();
  };
  worker.onmessageerror = () => failAll('The PDF engine sent a result that could not be read.');
  return worker;
}

async function callInThread(name: EngineFunctionName, args: unknown[]): Promise<unknown> {
  const mod: Record<string, unknown> = (ORGANIZE_FUNCTIONS as readonly string[]).includes(name)
    ? await import('./pdfOrganizeEngine')
    : (SUITE_FUNCTIONS as readonly string[]).includes(name)
      ? await import('./pdfSuiteEngine')
      : await import('./pdfToTextEngine');
  return (mod[name] as (...a: unknown[]) => unknown)(...args);
}

/** A whole ArrayBuffer, or a Uint8Array covering all of one, can be referenced by id. */
function bufferMarkerFor(value: unknown): BufferMarker | null {
  let buffer: ArrayBuffer;
  let view: boolean;
  if (value instanceof ArrayBuffer) {
    buffer = value;
    view = false;
  } else if (
    value instanceof Uint8Array &&
    value.buffer instanceof ArrayBuffer &&
    value.byteOffset === 0 &&
    value.byteLength === value.buffer.byteLength
  ) {
    buffer = value.buffer;
    view = true;
  } else {
    return null;
  }
  if (buffer.byteLength === 0) return null; // empty or detached

  const id = idForBuffer(buffer);
  if (heldByWorker.has(id)) return { __engineBuffer: id, view };
  heldByWorker.add(id);
  // Copy and transfer the copy: about half the main-thread cost of postMessage cloning it.
  return { __engineBuffer: id, bytes: buffer.slice(0), view };
}

function idForBuffer(buffer: ArrayBuffer): number {
  let id = bufferIds.get(buffer);
  if (id === undefined) {
    id = nextBufferId++;
    bufferIds.set(buffer, id);
    bufferRegistry?.register(buffer, id);
  }
  return id;
}

/**
 * Lets the worker read `buffer`'s bytes from the File/Blob it came from. Posting a Blob is
 * nearly free, so a freshly opened file reaches the worker without a main-thread copy.
 */
export function primePdfBuffer(buffer: ArrayBuffer, source: Blob): void {
  const target = getWorker();
  if (!target || buffer.byteLength !== source.size) return;
  const id = idForBuffer(buffer);
  if (heldByWorker.has(id)) return;
  heldByWorker.add(id);
  send(target, { type: 'prime', buffer: id, source });
}

function encodeBuffers(args: unknown[]): unknown[] {
  return args.map((arg) => {
    const marker = bufferMarkerFor(arg);
    if (marker) return marker;
    if (Array.isArray(arg)) return arg.map((item) => bufferMarkerFor(item) ?? item);
    return arg;
  });
}

function postCall(id: number, call: PendingCall) {
  const target = getWorker();
  if (!target) {
    callInThread(call.name, call.args).then(call.resolve, call.reject);
    return;
  }
  call.callbacks.clear();
  const withCallbacks = mapArgFunctions(
    call.args,
    (value) => typeof value === 'function',
    (fn) => {
      const callback = call.callbacks.size + 1;
      call.callbacks.set(callback, fn as (...a: unknown[]) => unknown);
      return { __engineCallback: callback };
    },
  );
  const sentBuffers = new Set<number>();
  const transfer: ArrayBuffer[] = [];
  const args = encodeBuffers(withCallbacks);
  for (const arg of args.flat()) {
    if (arg && typeof arg === 'object' && 'bytes' in arg) {
      const marker = arg as BufferMarker;
      sentBuffers.add(marker.__engineBuffer);
      if (marker.bytes && !transfer.includes(marker.bytes)) transfer.push(marker.bytes);
    }
  }
  pending.set(id, call);
  try {
    send(target, { type: 'call', id, name: call.name, args }, transfer);
  } catch {
    // Something in the arguments can't be cloned; run it here instead.
    pending.delete(id);
    for (const bufferId of sentBuffers) heldByWorker.delete(bufferId);
    callInThread(call.name, call.args).then(call.resolve, call.reject);
  }
}

function callEngine(name: EngineFunctionName, args: unknown[]): Promise<unknown> {
  if (!getWorker()) return callInThread(name, args);
  return new Promise((resolve, reject) => {
    postCall(nextId++, { name, args, resolve, reject, callbacks: new Map() });
  });
}

function bind<K extends EngineFunctionName>(name: K): EngineApi[K] {
  return ((...args: unknown[]) => callEngine(name, args)) as unknown as EngineApi[K];
}

export const getPdfPageCount = bind('getPdfPageCount');
export const mergePdfBuffers = bind('mergePdfBuffers');
export const splitPdfBuffer = bind('splitPdfBuffer');
export const rotatePdfPages = bind('rotatePdfPages');
export const rearrangePdfPages = bind('rearrangePdfPages');

export const addPageNumbersToPdf = bind('addPageNumbersToPdf');
export const compressPdfBuffer = bind('compressPdfBuffer');
export const imagesToPdfBuffer = bind('imagesToPdfBuffer');
export const applyWatermarkToPdf = bind('applyWatermarkToPdf');
export const removeWatermarkFromPdf = bind('removeWatermarkFromPdf');
export const signPdfBuffer = bind('signPdfBuffer');
export const protectPdfBuffer = bind('protectPdfBuffer');
export const inspectPdfSecurity = bind('inspectPdfSecurity');
export const looksEncrypted = bind('looksEncrypted');
export const unlockPdfBuffer = bind('unlockPdfBuffer');
export const redactPdfBuffer = bind('redactPdfBuffer');
export const inspectPdfFormFields = bind('inspectPdfFormFields');
export const editPdfBuffer = bind('editPdfBuffer');
export const extractPdfNotes = bind('extractPdfNotes');
export const savePdfWithNotes = bind('savePdfWithNotes');
export const inspectDigitalSignatures = bind('inspectDigitalSignatures');

export const extractDocumentLayout = bind('extractDocumentLayout');
