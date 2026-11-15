/**
 * Main-thread access to the PDF engines. Each export has the same signature as the engine
 * function it wraps, but the work runs in a Web Worker so the UI stays responsive on large
 * PDFs. Buffers passed in are copied (callers keep using theirs); results are transferred back.
 *
 * Falls back to running in-thread where Workers aren't available, or if arguments can't be
 * sent to the worker.
 */
import {
  mapArgFunctions,
  ORGANIZE_FUNCTIONS,
  SUITE_FUNCTIONS,
  type EngineApi,
  type EngineFunctionName,
  type EngineRequest,
  type EngineResponse,
} from './engineProtocol';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  callbacks: Map<number, (...args: unknown[]) => unknown>;
}

const pending = new Map<number, PendingCall>();
let nextId = 1;
let worker: Worker | null = null;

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
  worker.onmessage = (event: MessageEvent<EngineResponse>) => {
    const message = event.data;
    const call = pending.get(message.id);
    if (!call) return;
    if (message.type === 'callback') {
      call.callbacks.get(message.callback)?.(...message.args);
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

function callEngine(name: EngineFunctionName, args: unknown[]): Promise<unknown> {
  const target = getWorker();
  if (!target) return callInThread(name, args);

  const id = nextId++;
  const callbacks = new Map<number, (...a: unknown[]) => unknown>();
  const sendArgs = mapArgFunctions(
    args,
    (value) => typeof value === 'function',
    (fn) => {
      const callback = callbacks.size + 1;
      callbacks.set(callback, fn as (...a: unknown[]) => unknown);
      return { __engineCallback: callback };
    },
  );

  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, callbacks });
    try {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage has no target origin
      target.postMessage({ id, name, args: sendArgs } satisfies EngineRequest);
    } catch {
      // Something in the arguments can't be cloned; run it here instead.
      pending.delete(id);
      callInThread(name, args).then(resolve, reject);
    }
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
export const unlockPdfBuffer = bind('unlockPdfBuffer');
export const redactPdfBuffer = bind('redactPdfBuffer');
export const inspectPdfFormFields = bind('inspectPdfFormFields');
export const editPdfBuffer = bind('editPdfBuffer');
export const extractPdfNotes = bind('extractPdfNotes');
export const savePdfWithNotes = bind('savePdfWithNotes');
export const inspectDigitalSignatures = bind('inspectDigitalSignatures');

export const extractDocumentLayout = bind('extractDocumentLayout');
