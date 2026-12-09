import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFPageLeaf,
  PDFRef,
  degrees,
} from '@cantoo/pdf-lib';
import { appendPages, keepOnlyShownPages, tagPages } from './pdfPageScope';
import { assertNotEncrypted } from './pdfStructure';

export type SplitMode = 'extract-single' | 'split-ranges' | 'every-page';

export interface SplitPdfOptions {
  mode: SplitMode;
  rangeInput?: string;
  baseFileName?: string;
}

export interface SplitPdfOutput {
  fileName: string;
  pageNumbers: number[];
  bytes: Uint8Array;
}

export interface RearrangePageSpec {
  originalPageNumber: number;
  rotationDelta?: number;
}

export interface ZipInputFile {
  fileName: string;
  bytes: Uint8Array;
}

function normalizeRotationDelta(currentAngle: number, delta: number): number {
  return (((currentAngle + delta) % 360) + 360) % 360;
}

function sanitizeBaseFileName(baseFileName?: string): string {
  const cleaned = (baseFileName ?? 'document').replace(/\.pdf$/i, '').trim();
  return cleaned || 'document';
}

/**
 * Reads a PDF buffer in memory and returns its total page count.
 */
export async function getPdfPageCount(buffer: ArrayBuffer | Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  return doc.getPageCount();
}

/**
 * Combines multiple PDF buffers sequentially into a single PDF document.
 */
export async function mergePdfBuffers(
  buffers: Array<ArrayBuffer | Uint8Array>,
): Promise<Uint8Array> {
  if (buffers.length === 0) {
    throw new Error('Add at least one PDF file to merge.');
  }

  const merged = await PDFDocument.create();
  for (const buffer of buffers) {
    const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
    tagPages(src, merged.getPageCount());
    await appendPages(merged, src, src.getPageIndices());
  }
  keepOnlyShownPages(merged);

  return merged.save({ updateFieldAppearances: false });
}

/**
 * Parses comma-separated page range strings (e.g. "1-3, 5, 7-8") into ordered
 * 1-based page number groups clamped to 1..totalPages.
 */
export function parsePageRangeGroups(rangeInput: string, totalPages: number): number[][] {
  if (totalPages <= 0) return [];
  const trimmed = rangeInput.trim();
  if (!trimmed) {
    return [Array.from({ length: totalPages }, (_, idx) => idx + 1)];
  }

  const groups: number[][] = [];
  for (const rawPart of trimmed.split(',')) {
    const part = rawPart.trim();
    if (!part) continue;

    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      const rawStart = Math.min(a, b);
      const rawEnd = Math.max(a, b);
      const clampedStart = Math.max(1, rawStart);
      const clampedEnd = Math.min(totalPages, rawEnd);
      if (clampedStart <= clampedEnd) {
        const group: number[] = [];
        for (let p = clampedStart; p <= clampedEnd; p++) {
          group.push(p);
        }
        groups.push(group);
      }
      continue;
    }

    if (/^\d+$/.test(part)) {
      const pageNum = Number(part);
      if (pageNum >= 1 && pageNum <= totalPages) {
        groups.push([pageNum]);
      }
    }
  }

  return groups;
}

/**
 * Formats an arbitrary collection of 1-based page numbers into a compact sorted range string
 * such as "1-3, 5, 7-8".
 */
export function formatPageNumbersToRange(pageNumbers: number[]): string {
  const uniqueSorted = Array.from(new Set(pageNumbers.filter((n) => n >= 1))).sort((a, b) => a - b);
  if (uniqueSorted.length === 0) return '';

  const tokens: string[] = [];
  let start = uniqueSorted[0];
  let end = uniqueSorted[0];

  for (let i = 1; i < uniqueSorted.length; i++) {
    const curr = uniqueSorted[i];
    if (curr === end + 1) {
      end = curr;
    } else {
      tokens.push(start === end ? `${start}` : `${start}-${end}`);
      start = curr;
      end = curr;
    }
  }
  tokens.push(start === end ? `${start}` : `${start}-${end}`);

  return tokens.join(', ');
}

/**
 * Copies the requested 1-based page numbers from a source PDF into a new PDF buffer.
 */
export async function extractPagesFromPdf(
  buffer: ArrayBuffer | Uint8Array,
  pageNumbersOneBased: number[],
): Promise<Uint8Array> {
  const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const totalPages = src.getPageCount();
  const validIndices = pageNumbersOneBased
    .filter((p) => Number.isInteger(p) && p >= 1 && p <= totalPages)
    .map((p) => p - 1);

  if (validIndices.length === 0) {
    throw new Error(`Select at least one valid page between 1 and ${totalPages}.`);
  }

  tagPages(src);
  return copyPagesToNewPdf(src, validIndices);
}

/** Builds a PDF from 0-based pages of `src` (numbered by `tagPages`) and nothing else. */
async function copyPagesToNewPdf(src: PDFDocument, indices: number[]): Promise<Uint8Array> {
  const outDoc = await PDFDocument.create();
  await appendPages(outDoc, src, indices);
  keepOnlyShownPages(outDoc);
  return outDoc.save({ updateFieldAppearances: false });
}

/**
 * Splits a PDF buffer according to the chosen split mode: single extracted PDF,
 * multiple PDFs by comma-separated ranges, or every page as an individual PDF.
 */
export async function splitPdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: SplitPdfOptions,
): Promise<SplitPdfOutput[]> {
  const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const totalPages = src.getPageCount();
  if (totalPages === 0) {
    throw new Error('The uploaded PDF has no pages.');
  }

  const baseName = sanitizeBaseFileName(options.baseFileName);
  tagPages(src);

  const buildSubPdf = async (pageNumbers: number[], fileName: string): Promise<SplitPdfOutput> => {
    const indices = pageNumbers.map((p) => p - 1);
    return { fileName, pageNumbers, bytes: await copyPagesToNewPdf(src, indices) };
  };

  if (options.mode === 'every-page') {
    const outputs: SplitPdfOutput[] = [];
    for (let p = 1; p <= totalPages; p++) {
      outputs.push(await buildSubPdf([p], `${baseName}-page-${p}.pdf`));
    }
    return outputs;
  }

  const rawRange = options.rangeInput?.trim() ?? '';
  const groups = parsePageRangeGroups(rawRange, totalPages);
  if (groups.length === 0) {
    throw new Error(
      `No valid pages matched "${rawRange}". Enter numbers or ranges between 1 and ${totalPages} (e.g. 1-3, 5).`,
    );
  }

  if (options.mode === 'extract-single') {
    const flatPages = groups.flat();
    return [await buildSubPdf(flatPages, `${baseName}-extracted.pdf`)];
  }

  const usedNames = new Set<string>();
  const outputs: SplitPdfOutput[] = [];
  for (let idx = 0; idx < groups.length; idx++) {
    const group = groups[idx];
    const rangeLabel =
      group.length === 1 ? `${group[0]}` : `${group[0]}-${group[group.length - 1]}`;
    let fileName = `${baseName}-pages-${rangeLabel}.pdf`;
    if (usedNames.has(fileName)) {
      fileName = `${baseName}-part-${idx + 1}-pages-${rangeLabel}.pdf`;
    }
    usedNames.add(fileName);
    outputs.push(await buildSubPdf(group, fileName));
  }

  return outputs;
}

/**
 * Applies relative rotation deltas (e.g. -90, 90, 180, 270) to selected 1-based pages
 * while leaving all other pages at their original rotation.
 */
export async function rotatePdfPages(
  buffer: ArrayBuffer | Uint8Array,
  rotationsByOneBasedPage: Record<number, number>,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const totalPages = doc.getPageCount();

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    const delta = rotationsByOneBasedPage[pageIdx + 1] ?? 0;
    if (delta === 0) continue;
    const page = doc.getPage(pageIdx);
    const currentAngle = page.getRotation().angle;
    page.setRotation(degrees(normalizeRotationDelta(currentAngle, delta)));
  }

  return doc.save();
}

/**
 * Builds a new PDF following the supplied ordered page specifications, allowing reordering,
 * duplication, deletion, and per-page relative rotation deltas.
 */
export async function rearrangePdfPages(
  buffer: ArrayBuffer | Uint8Array,
  pageSpec: RearrangePageSpec[],
): Promise<Uint8Array> {
  if (pageSpec.length === 0) {
    throw new Error('Keep at least one page before saving your rearranged PDF.');
  }

  // Reorder pages inside the original document, so bookmarks, forms, attachments and metadata
  // survive (copying pages into a new document would drop them).
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false });
  assertNotEncrypted(doc);
  const originalPages = doc.getPages();
  const totalPages = originalPages.length;

  for (const spec of pageSpec) {
    if (
      !Number.isInteger(spec.originalPageNumber) ||
      spec.originalPageNumber < 1 ||
      spec.originalPageNumber > totalPages
    ) {
      throw new Error(
        `Invalid page number ${spec.originalPageNumber}. Source PDF has ${totalPages} pages.`,
      );
    }
  }

  tagPages(doc);
  const copiedAfter = doc.context.largestObjectNumber;
  const used = new Set<number>();
  const finalPages = [];
  for (const spec of pageSpec) {
    const index = spec.originalPageNumber - 1;
    // A page listed twice is duplicated; the same page object can't sit in the tree twice.
    const page = used.has(index) ? (await doc.copyPages(doc, [index]))[0] : originalPages[index];
    used.add(index);
    finalPages.push({ page, delta: spec.rotationDelta ?? 0 });
  }

  // Rebuild the page tree as a single flat list under the root Pages node. Attributes pages
  // inherit from intermediate tree nodes (resources, page boxes, rotation) are copied onto each
  // page first, since those nodes are dropped.
  const rootRef = doc.catalog.get(PDFName.of('Pages'));
  if (!(rootRef instanceof PDFRef)) throw new Error('This PDF has an invalid page tree.');
  const root = doc.context.lookup(rootRef, PDFDict);
  for (const { page } of finalPages) {
    for (const key of PDFPageLeaf.InheritableEntries) {
      const name = PDFName.of(key);
      if (!page.node.has(name)) {
        const inherited = page.node.getInheritableAttribute(name);
        if (inherited) page.node.set(name, inherited);
      }
    }
    page.node.setParent(rootRef);
  }
  root.set(PDFName.of('Kids'), doc.context.obj(finalPages.map(({ page }) => page.ref)));
  root.set(PDFName.of('Count'), PDFNumber.of(finalPages.length));

  for (const { page, delta } of finalPages) {
    if (delta !== 0) {
      page.setRotation(degrees(normalizeRotationDelta(page.getRotation().angle, delta)));
    }
  }

  const deletedPages = new Set(
    originalPages.filter((_, index) => !used.has(index)).map((page) => page.ref),
  );
  keepOnlyShownPages(doc, {
    pages: finalPages.map(({ page }) => page),
    deletedPages,
    copiedAfter,
  });

  return doc.save({ updateFieldAppearances: false });
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Packages multiple files into a valid uncompressed (Store) ZIP archive entirely in memory.
 */
export function buildZipArchive(files: ZipInputFile[]): Uint8Array {
  const encoder = new TextEncoder();
  const usedNames = new Set<string>();
  const prepared = files.map((file) => {
    // Two entries with the same name would overwrite each other when extracted.
    const [, stem, ext] = /^(.*?)(\.[^./]*)?$/s.exec(file.fileName) ?? ['', file.fileName, ''];
    let fileName = file.fileName;
    for (let n = 2; usedNames.has(fileName.toLowerCase()); n++) {
      fileName = `${stem} (${n})${ext ?? ''}`;
    }
    usedNames.add(fileName.toLowerCase());
    const nameBytes = encoder.encode(fileName);
    const crc = computeCrc32(file.bytes);
    return {
      nameBytes,
      bytes: file.bytes,
      crc,
      localHeaderOffset: 0,
    };
  });

  let localSectionSize = 0;
  let centralDirSize = 0;
  for (const entry of prepared) {
    entry.localHeaderOffset = localSectionSize;
    localSectionSize += 30 + entry.nameBytes.length + entry.bytes.length;
    centralDirSize += 46 + entry.nameBytes.length;
  }

  const totalSize = localSectionSize + centralDirSize + 22;
  const archive = new Uint8Array(totalSize);
  const view = new DataView(archive.buffer);

  let offset = 0;
  for (const entry of prepared) {
    view.setUint32(offset, 0x04034b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 0x0800, true);
    view.setUint16(offset + 8, 0, true);
    view.setUint16(offset + 10, 0, true);
    view.setUint16(offset + 12, 0, true);
    view.setUint32(offset + 14, entry.crc, true);
    view.setUint32(offset + 18, entry.bytes.length, true);
    view.setUint32(offset + 22, entry.bytes.length, true);
    view.setUint16(offset + 26, entry.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true);
    archive.set(entry.nameBytes, offset + 30);
    archive.set(entry.bytes, offset + 30 + entry.nameBytes.length);
    offset += 30 + entry.nameBytes.length + entry.bytes.length;
  }

  const centralDirStart = offset;
  for (const entry of prepared) {
    view.setUint32(offset, 0x02014b50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 20, true);
    view.setUint16(offset + 8, 0x0800, true);
    view.setUint16(offset + 10, 0, true);
    view.setUint16(offset + 12, 0, true);
    view.setUint16(offset + 14, 0, true);
    view.setUint32(offset + 16, entry.crc, true);
    view.setUint32(offset + 20, entry.bytes.length, true);
    view.setUint32(offset + 24, entry.bytes.length, true);
    view.setUint16(offset + 28, entry.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    view.setUint16(offset + 34, 0, true);
    view.setUint16(offset + 36, 0, true);
    view.setUint32(offset + 38, 0, true);
    view.setUint32(offset + 42, entry.localHeaderOffset, true);
    archive.set(entry.nameBytes, offset + 46);
    offset += 46 + entry.nameBytes.length;
  }

  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, centralDirSize, true);
  view.setUint32(offset + 16, centralDirStart, true);
  view.setUint16(offset + 20, 0, true);

  return archive;
}
