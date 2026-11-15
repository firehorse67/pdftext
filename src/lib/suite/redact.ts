/** Redact PDF: black-box redaction by search term or drawn box, and page flattening. */
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { extractDocumentLayout } from '../pdfToTextEngine';
import { renderPdfPagesToImages } from './images';
import { clearPdfMetadata, toArrayBuffer } from './shared';

export interface RedactionBox {
  pageNumber: number; // 1-based
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
}

export interface RedactPdfOptions {
  searchTerms: string[];
  manualBoxes?: RedactionBox[];
  scrubMetadata: boolean;
}

export interface RedactPdfResult {
  bytes: Uint8Array;
  redactedCount: number;
  affectedPages: number[];
}

/**
 * Redacts sensitive search terms and manual bounding boxes across PDF pages with black overlays
 * and optional metadata scrubbing.
 */
export async function redactPdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: RedactPdfOptions,
): Promise<RedactPdfResult> {
  const arrayBuffer = toArrayBuffer(buffer);
  const terms = options.searchTerms
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length > 0);
  const manualBoxes = options.manualBoxes ?? [];

  const doc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const pages = doc.getPages();
  const layout = await extractDocumentLayout(arrayBuffer);

  let redactedCount = 0;
  const affectedPageSet = new Set<number>();

  if (terms.length > 0) {
    for (const pageLayout of layout.pages) {
      const targetPage = pages[pageLayout.pageNumber - 1];
      if (!targetPage) continue;
      const { height } = targetPage.getSize();

      for (const item of pageLayout.items) {
        const lowerStr = item.str.toLowerCase();
        const matched = terms.some((term) => lowerStr.includes(term));
        if (!matched) continue;

        const rectX = Math.max(0, item.x - 2);
        const rectH = Math.max(8, item.height + item.fontSize * 0.35);
        const rectY = Math.max(0, height - item.baselineY - item.fontSize * 0.25);
        const rectW = Math.max(10, item.width + 6);

        targetPage.drawRectangle({
          x: rectX,
          y: rectY,
          width: rectW,
          height: rectH,
          color: rgb(0, 0, 0),
        });
        redactedCount += 1;
        affectedPageSet.add(pageLayout.pageNumber);
      }
    }
  }

  for (const box of manualBoxes) {
    const targetPage = pages[box.pageNumber - 1];
    if (!targetPage) continue;
    targetPage.drawRectangle({
      x: Math.max(0, box.xPt),
      y: Math.max(0, box.yPt),
      width: Math.max(4, box.widthPt),
      height: Math.max(4, box.heightPt),
      color: rgb(0, 0, 0),
    });
    redactedCount += 1;
    affectedPageSet.add(box.pageNumber);
  }

  if (options.scrubMetadata) {
    clearPdfMetadata(doc);
  }

  const bytes = await doc.save();
  return {
    bytes,
    redactedCount,
    affectedPages: [...affectedPageSet].sort((a, b) => a - b),
  };
}

/**
 * Renders every page to an image at `scale` (1 = 72 dpi) and rebuilds the PDF from those
 * images, destroying all underlying text and vector content. Pages keep their original
 * physical size, so a higher scale means sharper pages, not bigger ones. Main thread only.
 */
export async function flattenPdfPagesInBrowser(
  buffer: ArrayBuffer | Uint8Array,
  scale = 150 / 72,
  scrubMetadata = true,
): Promise<Uint8Array> {
  const rendered = await renderPdfPagesToImages(buffer, {
    format: 'png',
    scale,
    jpegQuality: 0.92,
  });
  const doc = await PDFDocument.create();
  for (const image of rendered) {
    const embedded = await doc.embedPng(image.bytes);
    const width = image.width / scale;
    const height = image.height / scale;
    const page = doc.addPage([width, height]);
    page.drawImage(embedded, { x: 0, y: 0, width, height });
  }
  if (scrubMetadata) clearPdfMetadata(doc);
  return doc.save({ useObjectStreams: true });
}
