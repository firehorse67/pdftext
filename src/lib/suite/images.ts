/** PDF to images (canvas rendering, main thread only) and images to PDF. */
import { PDFDocument } from '@cantoo/pdf-lib';
import { fitScaleToCanvasLimit } from '../canvasLimits';
import { openPdfDocument } from '../pdfWorker';
import { sanitizeBaseName, toArrayBuffer } from './shared';

export interface PdfToImagesOptions {
  format: 'png' | 'jpeg';
  scale: number;
  jpegQuality: number;
  baseFileName?: string;
  /**
   * Draws on top of each rendered page, in canvas pixels, before it is encoded. `scale` is the
   * page's actual scale, which is lower than requested for a page too big to draw at full size.
   */
  paintOver?: (ctx: CanvasRenderingContext2D, pageNumber: number, scale: number) => void;
}

export interface RenderedPdfImage {
  pageNumber: number;
  fileName: string;
  bytes: Uint8Array;
  dataUrl: string;
  width: number;
  height: number;
  /** Image pixels per PDF point: the requested scale, or lower for a very large page. */
  scale: number;
  mimeType: 'image/png' | 'image/jpeg';
}

export interface ImageInputItem {
  name: string;
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
  /** Overrides the `pixelsPerPoint` option for this image. */
  pixelsPerPoint?: number;
}

export interface ImagesToPdfOptions {
  pageSize: 'fit' | 'a4' | 'letter';
  orientation: 'auto' | 'portrait' | 'landscape';
  marginPt: number;
  /** Image pixels per point for 'fit' pages (default 1). */
  pixelsPerPoint?: number;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Renders every PDF page to PNG or JPEG images in the browser using PDF.js + `<canvas>`.
 */
export async function renderPdfPagesToImages(
  buffer: ArrayBuffer | Uint8Array,
  options: PdfToImagesOptions,
  onProgress?: (page: number, total: number) => void,
): Promise<RenderedPdfImage[]> {
  if (typeof document === 'undefined') {
    throw new Error('Canvas rendering requires a browser environment.');
  }

  const baseName = sanitizeBaseName(options.baseFileName);
  const loadingTask = openPdfDocument(new Uint8Array(toArrayBuffer(buffer)));
  const pdf = await loadingTask.promise;
  const results: RenderedPdfImage[] = [];
  const mimeType = options.format === 'png' ? 'image/png' : 'image/jpeg';
  const ext = options.format === 'png' ? 'png' : 'jpg';

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      onProgress?.(pageNumber, pdf.numPages);
      const page = await pdf.getPage(pageNumber);
      const size = page.getViewport({ scale: 1 });
      const scale = fitScaleToCanvasLimit(size.width, size.height, options.scale);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Unable to initialize 2D canvas context for image export.');
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport }).promise;

      let output = canvas;
      if (options.paintOver) {
        // Paint on a fresh copy, so no clip, transform or blending left by the page applies.
        output = document.createElement('canvas');
        output.width = canvas.width;
        output.height = canvas.height;
        const outputCtx = output.getContext('2d');
        if (!outputCtx) {
          throw new Error('Unable to initialize 2D canvas context for image export.');
        }
        outputCtx.drawImage(canvas, 0, 0);
        options.paintOver(outputCtx, pageNumber, scale);
      }

      const dataUrl =
        mimeType === 'image/png'
          ? output.toDataURL('image/png')
          : output.toDataURL('image/jpeg', Math.min(1, Math.max(0.2, options.jpegQuality)));
      const bytes = dataUrlToUint8Array(dataUrl);

      results.push({
        pageNumber,
        fileName: `${baseName}-page-${String(pageNumber).padStart(3, '0')}.${ext}`,
        bytes,
        dataUrl,
        width: canvas.width,
        height: canvas.height,
        scale,
        mimeType,
      });
    }
  } finally {
    await loadingTask.destroy();
  }

  return results;
}

/**
 * Converts PNG and JPEG image buffers into a single clean PDF document.
 */
export async function imagesToPdfBuffer(
  images: ImageInputItem[],
  options: ImagesToPdfOptions,
): Promise<Uint8Array> {
  if (images.length === 0) {
    throw new Error('Add at least one image to convert to PDF.');
  }

  const doc = await PDFDocument.create();
  const margin = Math.max(0, options.marginPt || 0);

  for (const item of images) {
    const embedded =
      item.mimeType === 'image/png'
        ? await doc.embedPng(item.bytes)
        : await doc.embedJpg(item.bytes);

    let pageWidth: number;
    let pageHeight: number;

    if (options.pageSize === 'fit') {
      const pixelsPerPoint = item.pixelsPerPoint ?? options.pixelsPerPoint ?? 1;
      pageWidth = embedded.width / pixelsPerPoint + margin * 2;
      pageHeight = embedded.height / pixelsPerPoint + margin * 2;
    } else {
      const baseW = options.pageSize === 'a4' ? 595.28 : 612;
      const baseH = options.pageSize === 'a4' ? 841.89 : 792;
      const useLandscape =
        options.orientation === 'landscape' ||
        (options.orientation === 'auto' && embedded.width > embedded.height);
      pageWidth = useLandscape ? baseH : baseW;
      pageHeight = useLandscape ? baseW : baseH;
    }

    const page = doc.addPage([pageWidth, pageHeight]);
    const availW = Math.max(10, pageWidth - margin * 2);
    const availH = Math.max(10, pageHeight - margin * 2);
    const scale = Math.min(availW / embedded.width, availH / embedded.height);
    const drawW = embedded.width * scale;
    const drawH = embedded.height * scale;

    page.drawImage(embedded, {
      x: (pageWidth - drawW) / 2,
      y: (pageHeight - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  return doc.save({ useObjectStreams: true });
}
