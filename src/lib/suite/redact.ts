/** Redact PDF: black-box redaction by search term or drawn box, and page flattening. */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFPage,
  closePath,
  fill,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  setFillingRgbColor,
} from '@cantoo/pdf-lib';
import { pdfjsLib } from '../pdfWorker';
import { renderPdfPagesToImages } from './images';
import {
  findRedactionAreas,
  polygonsOverlap,
  rectToDisplay,
  type Point,
  type RedactionArea,
} from './redactSearch';
import { clearPdfMetadata, toArrayBuffer } from './shared';

export type { RedactionArea } from './redactSearch';

/** A drawn box, in points from the bottom left of the page as displayed (rotated and cropped). */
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
  /** The PDF with black boxes drawn on it. Not secure: the content underneath is still there. */
  bytes: Uint8Array;
  redactedCount: number;
  affectedPages: number[];
  /** Everything to black out; pass to flattenPdfPagesInBrowser for secure output. */
  areas: RedactionArea[];
  /** Search terms that were not found anywhere. */
  unmatchedTerms: string[];
}

/** Removes annotations under the area: viewers draw them on top of page content, so on top of the box. */
function removeAnnotationsUnder(page: PDFPage, points: Point[], transform: number[]) {
  const annots = page.node.lookup(PDFName.of('Annots'));
  if (!(annots instanceof PDFArray)) return;
  for (let i = annots.size() - 1; i >= 0; i--) {
    const annot = annots.lookup(i);
    const rect = annot instanceof PDFDict ? annot.lookup(PDFName.of('Rect')) : undefined;
    if (!(rect instanceof PDFArray) || rect.size() < 4) continue;
    const values = [0, 1, 2, 3].map((n) => {
      const value = rect.lookup(n);
      return value instanceof PDFNumber ? value.asNumber() : 0;
    });
    if (polygonsOverlap(points, rectToDisplay(values, transform))) annots.remove(i);
  }
}

/**
 * Finds search terms and combines them with drawn boxes, then covers them all with black in a
 * copy of the PDF. For secure output, flatten the original with the returned `areas` instead.
 */
export async function redactPdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: RedactPdfOptions,
): Promise<RedactPdfResult> {
  const arrayBuffer = toArrayBuffer(buffer);
  const search = await findRedactionAreas(arrayBuffer, options.searchTerms);
  const areas = [...search.areas];

  for (const box of options.manualBoxes ?? []) {
    const page = search.pages[box.pageNumber - 1];
    if (!page) continue;
    const left = Math.max(0, box.xPt);
    const right = left + Math.max(4, box.widthPt);
    const bottom = page.height - Math.max(0, box.yPt);
    const top = bottom - Math.max(4, box.heightPt);
    areas.push({
      pageNumber: box.pageNumber,
      points: [
        [left, top],
        [right, top],
        [right, bottom],
        [left, bottom],
      ],
    });
  }

  const doc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const docPages = doc.getPages();
  for (const { pageNumber, points } of areas) {
    const page = docPages[pageNumber - 1];
    if (!page) continue;
    const { transform } = search.pages[pageNumber - 1];
    removeAnnotationsUnder(page, points, transform);
    const corners = points.map(([x, y]) => {
      const corner: Point = [x, y];
      pdfjsLib.Util.applyInverseTransform(corner, transform);
      return corner;
    });
    page.pushOperators(
      pushGraphicsState(),
      setFillingRgbColor(0, 0, 0),
      ...corners.map(([x, y], i) => (i === 0 ? moveTo(x, y) : lineTo(x, y))),
      closePath(),
      fill(),
      popGraphicsState(),
    );
  }

  if (options.scrubMetadata) {
    clearPdfMetadata(doc);
    doc.catalog.delete(PDFName.of('Metadata')); // XMP copy of the same metadata
  }

  return {
    bytes: await doc.save(),
    redactedCount: areas.length,
    affectedPages: [...new Set(areas.map((area) => area.pageNumber))].sort((a, b) => a - b),
    areas,
    unmatchedTerms: search.unmatchedTerms,
  };
}

/**
 * Renders every page to an image at `scale` (1 = 72 dpi) and rebuilds the PDF from those
 * images, destroying all underlying text and vector content. Pages keep their original
 * physical size, so a higher scale means sharper pages, not bigger ones. `areas` are painted
 * black on the finished page image, so form fields and annotations can't show through.
 * Main thread only.
 */
export async function flattenPdfPagesInBrowser(
  buffer: ArrayBuffer | Uint8Array,
  scale = 150 / 72,
  scrubMetadata = true,
  areas: RedactionArea[] = [],
): Promise<Uint8Array> {
  const rendered = await renderPdfPagesToImages(buffer, {
    format: 'png',
    scale,
    jpegQuality: 0.92,
    // Each page's own scale: a very large page is drawn at a lower one.
    paintOver: (ctx, pageNumber, pageScale) => {
      ctx.fillStyle = '#000000';
      for (const area of areas) {
        if (area.pageNumber !== pageNumber) continue;
        ctx.beginPath();
        for (const [x, y] of area.points) ctx.lineTo(x * pageScale, y * pageScale);
        ctx.closePath();
        ctx.fill();
      }
    },
  });
  const doc = await PDFDocument.create();
  for (const image of rendered) {
    const embedded = await doc.embedPng(image.bytes);
    const width = image.width / image.scale;
    const height = image.height / image.scale;
    const page = doc.addPage([width, height]);
    page.drawImage(embedded, { x: 0, y: 0, width, height });
  }
  if (scrubMetadata) clearPdfMetadata(doc);
  return doc.save({ useObjectStreams: true });
}
