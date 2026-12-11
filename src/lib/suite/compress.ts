/** Compress PDF: lossless structural rebuild and in-browser raster compression. */
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { assertNotEncrypted, removeUnreachableObjects } from '../pdfStructure';
import { ImageInputItem, imagesToPdfBuffer, renderPdfPagesToImages } from './images';
import { clearPdfMetadata, toUint8Array } from './shared';

export interface CompressPdfOptions {
  level: 'lossless' | 'balanced' | 'maximum';
  stripMetadata: boolean;
}

export interface CompressPdfResult {
  bytes: Uint8Array;
  originalBytes: number;
  compressedBytes: number;
  savedBytes: number;
  savedPercentage: number;
  pageCount: number;
}

/**
 * Rebuilds a clean PDF structure to eliminate incremental-update bloat, orphaned objects,
 * and optional document metadata while preserving crisp vector text and pages.
 */
export async function compressPdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: CompressPdfOptions,
): Promise<CompressPdfResult> {
  const raw = toUint8Array(buffer);
  const originalBytes = raw.byteLength;
  // Work on the document itself (not a page copy), so bookmarks, forms, attachments and
  // metadata survive. Re-saving collapses incremental updates; unreachable objects are dropped.
  const doc = await PDFDocument.load(raw, { ignoreEncryption: true, updateMetadata: false });
  assertNotEncrypted(doc);

  if (options.stripMetadata) {
    clearPdfMetadata(doc);
    doc.catalog.delete(PDFName.of('Metadata')); // XMP copy of the same metadata
  }
  removeUnreachableObjects(doc);

  const bytes = await doc.save({
    useObjectStreams: true,
    updateFieldAppearances: false,
    objectsPerTick: options.level === 'maximum' ? 80 : 50,
  });

  const compressedBytes = bytes.byteLength;
  const savedBytes = Math.max(0, originalBytes - compressedBytes);
  const savedPercentage = originalBytes > 0 ? Math.round((savedBytes / originalBytes) * 100) : 0;

  return {
    bytes,
    originalBytes,
    compressedBytes,
    savedBytes,
    savedPercentage,
    pageCount: doc.getPageCount(),
  };
}

/**
 * Browser-side aggressive PDF compression: rasterizes pages as JPEG images and rebuilds a compact PDF.
 */
export async function rasterizeAndCompressPdfInBrowser(
  buffer: ArrayBuffer | Uint8Array,
  scale: number,
  jpegQuality: number,
  stripMetadata: boolean,
  onProgress?: (page: number, total: number) => void,
): Promise<CompressPdfResult> {
  const originalBytes = toUint8Array(buffer).byteLength;
  const rendered = await renderPdfPagesToImages(
    buffer,
    { format: 'jpeg', scale, jpegQuality },
    onProgress,
  );
  const imageItems: ImageInputItem[] = rendered.map((img) => ({
    name: img.fileName,
    bytes: img.bytes,
    mimeType: 'image/jpeg',
    pixelsPerPoint: img.scale, // keep the original page size
  }));
  const bytes = await imagesToPdfBuffer(imageItems, {
    pageSize: 'fit',
    orientation: 'auto',
    marginPt: 0,
  });

  if (stripMetadata) {
    const doc = await PDFDocument.load(bytes);
    clearPdfMetadata(doc);
    const cleanedBytes = await doc.save({ useObjectStreams: true });
    const savedBytes = Math.max(0, originalBytes - cleanedBytes.byteLength);
    return {
      bytes: cleanedBytes,
      originalBytes,
      compressedBytes: cleanedBytes.byteLength,
      savedBytes,
      savedPercentage: originalBytes > 0 ? Math.round((savedBytes / originalBytes) * 100) : 0,
      pageCount: rendered.length,
    };
  }

  const savedBytes = Math.max(0, originalBytes - bytes.byteLength);
  return {
    bytes,
    originalBytes,
    compressedBytes: bytes.byteLength,
    savedBytes,
    savedPercentage: originalBytes > 0 ? Math.round((savedBytes / originalBytes) * 100) : 0,
    pageCount: rendered.length,
  };
}
