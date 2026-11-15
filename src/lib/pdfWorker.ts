import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
// oxlint-disable-next-line import/default -- Vite's ?url import provides the default export
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

// Browsers (main thread and our engine Web Worker) run pdf.js parsing in its own worker.
// Node (Vitest) has neither `window` nor `WorkerGlobalScope`, and uses pdf.js's fake worker.
const isBrowserLike =
  typeof window !== 'undefined' ||
  (typeof self !== 'undefined' &&
    typeof (self as { importScripts?: unknown }).importScripts === 'function') ||
  (typeof self !== 'undefined' && 'WorkerGlobalScope' in self);

if (isBrowserLike) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

/**
 * Opens a PDF with pdf.js using the app's standard options. Always open documents through
 * this helper, and release them with `loadingTask.destroy()` when done.
 */
export function openPdfDocument(data: Uint8Array) {
  return pdfjsLib.getDocument({ data, verbosity: 0 });
}

export { pdfjsLib };
