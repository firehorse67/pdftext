import { fitScaleToCanvasLimit } from './canvasLimits';
import { preparePdfForTools } from './pdfAccess';
import { openPdfDocument } from './pdfWorker';

export interface PdfPageThumbnail {
  pageNumber: number;
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Formats a byte length into a concise human-readable file size string.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Triggers a client-side file download from an in-memory Uint8Array.
 */
export function triggerBlobDownload(
  bytes: Uint8Array,
  fileName: string,
  mimeType = 'application/pdf',
): void {
  const safeCopy = new Uint8Array(bytes);
  const blob = new Blob([safeCopy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Renders lightweight PDF page thumbnails using PDF.js. For documents exceeding `maxPages`,
 * rasterizes the first `maxPages` thumbnails and returns metadata placeholders for remaining pages
 * so page controls remain fast and responsive.
 */
export async function renderPdfThumbnails(
  buffer: ArrayBuffer,
  maxPages = 60,
  onProgress?: (rendered: number, total: number) => void,
): Promise<PdfPageThumbnail[]> {
  const dataCopy = new Uint8Array(buffer.slice(0));
  const loadingTask = openPdfDocument(dataCopy);
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const thumbnails: PdfPageThumbnail[] = [];
  const hasDocumentCanvas =
    typeof document !== 'undefined' && typeof document.createElement === 'function';

  try {
    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
      onProgress?.(pageNumber, totalPages);
      const page = await pdf.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetWidth = 220;
      const scale = fitScaleToCanvasLimit(
        baseViewport.width,
        baseViewport.height,
        Math.max(0.15, Math.min(1, targetWidth / Math.max(1, baseViewport.width))),
      );
      const thumbViewport = page.getViewport({ scale });

      let dataUrl = '';
      if (hasDocumentCanvas && pageNumber <= maxPages) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(thumbViewport.width));
        canvas.height = Math.max(1, Math.round(thumbViewport.height));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvas, viewport: thumbViewport }).promise;
          dataUrl = canvas.toDataURL('image/png');
        }
      }

      thumbnails.push({
        pageNumber,
        dataUrl,
        width: Math.round(thumbViewport.width),
        height: Math.round(thumbViewport.height),
      });
    }
  } finally {
    await loadingTask.destroy();
  }

  return thumbnails;
}

/**
 * Validates and reads the first .pdf file from a FileList into an ArrayBuffer.
 */
/**
 * Reads the first chosen file as a PDF. Encrypted PDFs are decrypted into an in-memory copy
 * (asking for the password if needed) unless `keepEncryption` is set, as Unlock PDF does.
 */
export async function readSinglePdfFile(
  files: FileList | null,
  options: { keepEncryption?: boolean } = {},
): Promise<{ fileName: string; buffer: ArrayBuffer } | null> {
  if (!files || files.length === 0) return null;
  const file = files[0];
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    throw new Error('Please choose a valid .pdf file.');
  }
  const buffer = await file.arrayBuffer();
  if (options.keepEncryption) return { fileName: file.name, buffer };
  return {
    fileName: file.name,
    buffer: (await preparePdfForTools(buffer, file.name, file)).buffer,
  };
}

/**
 * Produces an output filename by appending a suffix before `.pdf`.
 */
export function deriveOutputFileName(fileName: string, suffix: string, ext = 'pdf'): string {
  const base = fileName.replace(/\.pdf$/i, '').trim() || 'document';
  return `${base}-${suffix}.${ext}`;
}

export interface RenderedPagePreview {
  pageNumber: number;
  dataUrl: string;
  widthPt: number;
  heightPt: number;
}

/**
 * Renders a single PDF page to a crisp PNG data URL alongside its unscaled PDF point dimensions.
 */
export async function renderPdfPagePreview(
  buffer: ArrayBuffer,
  pageNumber: number,
  targetWidth = 760,
): Promise<RenderedPagePreview> {
  const dataCopy = new Uint8Array(buffer.slice(0));
  const loadingTask = openPdfDocument(dataCopy);
  const pdf = await loadingTask.promise;

  try {
    const safePage = Math.min(pdf.numPages, Math.max(1, pageNumber));
    const page = await pdf.getPage(safePage);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = fitScaleToCanvasLimit(
      baseViewport.width,
      baseViewport.height,
      Math.max(0.4, Math.min(2.4, targetWidth / Math.max(1, baseViewport.width))),
    );
    const viewport = page.getViewport({ scale });

    let dataUrl = '';
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, viewport }).promise;
        dataUrl = canvas.toDataURL('image/png');
      }
    }

    return {
      pageNumber: safePage,
      dataUrl,
      widthPt: baseViewport.width,
      heightPt: baseViewport.height,
    };
  } finally {
    await loadingTask.destroy();
  }
}
