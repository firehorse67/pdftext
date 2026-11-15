/** Redact PDF: black-box redaction by search term or drawn box, and page flattening. */
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { extractDocumentLayout } from '../pdfToTextEngine';
import { imagesToPdfBuffer, renderPdfPagesToImages } from './images';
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
 * Renders an entire PDF (such as a redacted document) into flat rasterized canvas pages
 * and rebuilds a clean image-backed PDF so underlying redacted text streams cannot be copied.
 */
export async function flattenPdfPagesInBrowser(
  buffer: ArrayBuffer | Uint8Array,
  scale = 1.6,
  scrubMetadata = true,
): Promise<Uint8Array> {
  const rendered = await renderPdfPagesToImages(buffer, {
    format: 'png',
    scale,
    jpegQuality: 0.92,
  });
  const pdfBytes = await imagesToPdfBuffer(
    rendered.map((img) => ({
      name: img.fileName,
      bytes: img.bytes,
      mimeType: 'image/png',
    })),
    {
      pageSize: 'fit',
      orientation: 'auto',
      marginPt: 0,
    },
  );
  if (!scrubMetadata) return pdfBytes;
  const doc = await PDFDocument.load(pdfBytes);
  clearPdfMetadata(doc);
  return doc.save({ useObjectStreams: true });
}
