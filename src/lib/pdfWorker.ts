import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
// oxlint-disable-next-line import/default -- Vite's ?url import provides the default export
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

// Browsers (main thread and our engine Web Worker) run pdf.js parsing in its own worker.
// Node (Vitest) has neither `window` nor `WorkerGlobalScope`, and uses pdf.js's fake worker.
const isBrowserLike =
  typeof window !== 'undefined' || (typeof self !== 'undefined' && 'WorkerGlobalScope' in self);

if (isBrowserLike) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

/**
 * Where pdf.js finds its WebAssembly decoders (JPEG 2000, JBIG2, colour profiles), CJK
 * character maps and standard fonts: served by the app under /pdfjs/ (see lazyAssetsPlugin
 * in vite.config.ts), or read from node_modules when running under Node (tests).
 */
function pdfjsDataBase(): string | undefined {
  // Absolute, so it also resolves inside our engine Web Worker (which has no document).
  if (isBrowserLike) return new URL('/pdfjs/', self.location.href).href;
  try {
    // Built from parts so Vite doesn't treat it as an asset import.
    const relative = ['..', '..', 'node_modules', 'pdfjs-dist', ''].join('/');
    return decodeURIComponent(new URL(relative, import.meta.url).pathname);
  } catch {
    return undefined;
  }
}

const dataBase = pdfjsDataBase();
const dataOptions = dataBase
  ? {
      cMapUrl: `${dataBase}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${dataBase}standard_fonts/`,
      wasmUrl: `${dataBase}wasm/`,
      iccUrl: `${dataBase}iccs/`,
      // Let pdf.js's own worker fetch these files. Without this, pdf.js decides by checking the
      // URLs against document.baseURI, which throws inside a Web Worker.
      ...(isBrowserLike ? { useWorkerFetch: true } : {}),
    }
  : {};

/**
 * Opens a PDF with pdf.js using the app's standard options. Always open documents through
 * this helper, and release them with `loadingTask.destroy()` when done.
 */
export function openPdfDocument(
  data: Uint8Array,
  password?: string,
  extra: { fontExtraProperties?: boolean } = {},
) {
  return pdfjsLib.getDocument({ data, verbosity: 0, password, ...dataOptions, ...extra });
}

export { pdfjsLib };
