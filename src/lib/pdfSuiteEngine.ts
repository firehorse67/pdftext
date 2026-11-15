import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOptionList,
  PDFRadioGroup,
  PDFRawStream,
  PDFRef,
  PDFString,
  PDFTextField,
  StandardFonts,
  decodePDFRawStream,
  degrees,
  rgb,
} from 'pdf-lib';
import {
  assertSupportedSecurity,
  authenticateStandardPassword,
  buildPermissionFlags,
  decryptStandardEncryptedPdf,
  describePdfEncryption,
  encryptPdfDocument,
  findUnsupportedPdfPasswordChars,
  generateRandomPassword,
  parseStandardSecurity,
  type PdfAuthResult,
  type PdfEncryptionAlgorithm,
} from './pdfEncryption';
import { extractDocumentLayout } from './pdfToTextEngine';

export { findUnsupportedPdfPasswordChars, type PdfEncryptionAlgorithm };
import { pdfjsLib } from './pdfWorker';

export type PageNumberPosition =
  | 'bottom-center'
  | 'bottom-right'
  | 'bottom-left'
  | 'top-center'
  | 'top-right'
  | 'top-left';

export type PageNumberFormat = 'n' | 'page-n' | 'n-of-total' | 'page-n-of-total';

export interface PageNumberOptions {
  position: PageNumberPosition;
  format: PageNumberFormat;
  startNumber: number;
  fontSize: number;
  marginPt: number;
  skipFirstPage?: boolean;
}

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

export interface PdfToImagesOptions {
  format: 'png' | 'jpeg';
  scale: number;
  jpegQuality: number;
  baseFileName?: string;
}

export interface RenderedPdfImage {
  pageNumber: number;
  fileName: string;
  bytes: Uint8Array;
  dataUrl: string;
  width: number;
  height: number;
  mimeType: 'image/png' | 'image/jpeg';
}

export interface ImageInputItem {
  name: string;
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
}

export interface ImagesToPdfOptions {
  pageSize: 'fit' | 'a4' | 'letter';
  orientation: 'auto' | 'portrait' | 'landscape';
  marginPt: number;
}

export type WatermarkPosition =
  | 'center-diagonal'
  | 'tiled'
  | 'top-center'
  | 'bottom-center';

export interface WatermarkOptions {
  text: string;
  opacity: number;
  fontSize: number;
  rotationDeg: number;
  position: WatermarkPosition;
  colorHex: string;
  logoPngBytes?: Uint8Array;
}

export interface RemoveWatermarkOptions {
  targetText?: string;
  removeAnnotations: boolean;
}

export interface RemoveWatermarkResult {
  bytes: Uint8Array;
  removedAnnotations: number;
  cleanedPages: number;
}

export type SignaturePosition =
  | 'bottom-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'center'
  | 'top-right';

export interface SignPdfOptions {
  pageNumber: number; // 1-based, or 0 for all pages
  signaturePngBytes: Uint8Array;
  position: SignaturePosition;
  widthPt: number;
  signerName?: string;
  includeDate?: boolean;
  customXRatio?: number;
  customYRatio?: number;
}

export interface ProtectPdfOptions {
  userPassword: string;
  ownerPassword?: string;
  allowPrinting: boolean;
  allowCopying: boolean;
  scrubMetadata: boolean;
  mode?: 'lock-cover' | 'metadata-shield';
  /** Defaults to AES-256; RC4 128-bit only for very old PDF viewers. */
  encryption?: PdfEncryptionAlgorithm;
}

export interface PdfSecurityInfo {
  isPdfTextLocked: boolean;
  isEncryptedOrRestricted: boolean;
  allowPrinting: boolean;
  allowCopying: boolean;
  /** e.g. "AES-256" or "RC4 128-bit", for standard-encrypted PDFs. */
  encryptionLabel?: string;
}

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

function toUint8Array(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function toArrayBuffer(input: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (input instanceof ArrayBuffer) return input.slice(0);
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  return copy.buffer;
}

function sanitizeBaseName(baseFileName?: string): string {
  const cleaned = (baseFileName ?? 'document').replace(/\.pdf$/i, '').trim();
  return cleaned || 'document';
}

function clearPdfMetadata(doc: PDFDocument): void {
  doc.setTitle('');
  doc.setAuthor('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.setProducer('');
  doc.setCreator('');
}

function parseHexColor(colorHex: string): { r: number; g: number; b: number } {
  const cleaned = colorHex.replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return {
      r: parseInt(cleaned.slice(0, 2), 16) / 255,
      g: parseInt(cleaned.slice(2, 4), 16) / 255,
      b: parseInt(cleaned.slice(4, 6), 16) / 255,
    };
  }
  return { r: 0.45, g: 0.5, b: 0.56 };
}

export function formatPageNumberLabel(
  pageNumber: number,
  totalPages: number,
  format: PageNumberFormat,
): string {
  switch (format) {
    case 'page-n':
      return `Page ${pageNumber}`;
    case 'n-of-total':
      return `${pageNumber} / ${totalPages}`;
    case 'page-n-of-total':
      return `Page ${pageNumber} of ${totalPages}`;
    case 'n':
    default:
      return `${pageNumber}`;
  }
}

/**
 * Draws formatted page numbers onto every target page of a PDF document.
 */
export async function addPageNumbersToPdf(
  buffer: ArrayBuffer | Uint8Array,
  options: PageNumberOptions,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const pageCount = pages.length;
  const fontSize = Math.max(6, Math.min(48, options.fontSize || 11));
  const margin = Math.max(8, Math.min(144, options.marginPt || 24));
  const totalDisplayed = Math.max(1, options.startNumber + pageCount - 1);

  for (let i = 0; i < pageCount; i++) {
    if (options.skipFirstPage && i === 0) continue;

    const page = pages[i];
    const { width, height } = page.getSize();
    const displayNum = options.startNumber + i;
    const label = formatPageNumberLabel(displayNum, totalDisplayed, options.format);
    const textWidth = font.widthOfTextAtSize(label, fontSize);

    let x = width / 2 - textWidth / 2;
    if (options.position.endsWith('-left')) {
      x = margin;
    } else if (options.position.endsWith('-right')) {
      x = Math.max(margin, width - margin - textWidth);
    }

    const y = options.position.startsWith('top-')
      ? Math.max(margin, height - margin - fontSize)
      : margin;

    page.drawText(label, {
      x,
      y,
      size: fontSize,
      font,
      color: rgb(0.15, 0.2, 0.28),
    });
  }

  return doc.save();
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
  const src = await PDFDocument.load(raw, { ignoreEncryption: true });
  const rebuilt = await PDFDocument.create();
  const pageIndices = src.getPageIndices();
  const copiedPages = await rebuilt.copyPages(src, pageIndices);
  for (const page of copiedPages) {
    rebuilt.addPage(page);
  }

  if (options.stripMetadata) {
    clearPdfMetadata(rebuilt);
  } else {
    const title = src.getTitle();
    const author = src.getAuthor();
    if (title) rebuilt.setTitle(title);
    if (author) rebuilt.setAuthor(author);
  }

  const bytes = await rebuilt.save({
    useObjectStreams: true,
    objectsPerTick: options.level === 'maximum' ? 80 : 50,
  });

  const compressedBytes = bytes.byteLength;
  const savedBytes = Math.max(0, originalBytes - compressedBytes);
  const savedPercentage =
    originalBytes > 0 ? Math.round((savedBytes / originalBytes) * 100) : 0;

  return {
    bytes,
    originalBytes,
    compressedBytes,
    savedBytes,
    savedPercentage,
    pageCount: copiedPages.length,
  };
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
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(toArrayBuffer(buffer)),
    verbosity: 0,
  });
  const pdf = await loadingTask.promise;
  const results: RenderedPdfImage[] = [];
  const mimeType = options.format === 'png' ? 'image/png' : 'image/jpeg';
  const ext = options.format === 'png' ? 'png' : 'jpg';

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      onProgress?.(pageNumber, pdf.numPages);
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: options.scale });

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

      const dataUrl =
        mimeType === 'image/png'
          ? canvas.toDataURL('image/png')
          : canvas.toDataURL('image/jpeg', Math.min(1, Math.max(0.2, options.jpegQuality)));
      const bytes = dataUrlToUint8Array(dataUrl);

      results.push({
        pageNumber,
        fileName: `${baseName}-page-${String(pageNumber).padStart(3, '0')}.${ext}`,
        bytes,
        dataUrl,
        width: canvas.width,
        height: canvas.height,
        mimeType,
      });
    }
  } finally {
    await pdf.destroy();
  }

  return results;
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
      savedPercentage:
        originalBytes > 0 ? Math.round((savedBytes / originalBytes) * 100) : 0,
      pageCount: rendered.length,
    };
  }

  const savedBytes = Math.max(0, originalBytes - bytes.byteLength);
  return {
    bytes,
    originalBytes,
    compressedBytes: bytes.byteLength,
    savedBytes,
    savedPercentage:
      originalBytes > 0 ? Math.round((savedBytes / originalBytes) * 100) : 0,
    pageCount: rendered.length,
  };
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
      pageWidth = embedded.width + margin * 2;
      pageHeight = embedded.height + margin * 2;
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

/**
 * Applies text and/or PNG logo watermarks across every page of a PDF document.
 */
export async function applyWatermarkToPdf(
  buffer: ArrayBuffer | Uint8Array,
  options: WatermarkOptions,
): Promise<Uint8Array> {
  const text = options.text.trim();
  if (!text && !options.logoPngBytes) {
    throw new Error('Enter watermark text or upload a PNG watermark logo.');
  }

  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const logoImage = options.logoPngBytes
    ? await doc.embedPng(options.logoPngBytes)
    : null;
  const { r, g, b } = parseHexColor(options.colorHex);
  const color = rgb(r, g, b);
  const opacity = Math.min(1, Math.max(0.05, options.opacity));
  const fontSize = Math.max(8, Math.min(120, options.fontSize || 42));
  const rotation = degrees(options.rotationDeg || 0);

  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();

    if (text) {
      const textWidth = font.widthOfTextAtSize(text, fontSize);
      if (options.position === 'tiled') {
        const cols = [width * 0.18, width * 0.5, width * 0.82];
        const rows = [height * 0.2, height * 0.5, height * 0.8];
        for (const cx of cols) {
          for (const cy of rows) {
            page.drawText(text, {
              x: Math.max(12, cx - textWidth * 0.45),
              y: cy,
              size: Math.max(12, fontSize * 0.72),
              font,
              color,
              opacity,
              rotate: rotation,
            });
          }
        }
      } else if (options.position === 'top-center') {
        page.drawText(text, {
          x: Math.max(16, (width - textWidth) / 2),
          y: Math.max(24, height - fontSize - 32),
          size: fontSize,
          font,
          color,
          opacity,
          rotate: rotation,
        });
      } else if (options.position === 'bottom-center') {
        page.drawText(text, {
          x: Math.max(16, (width - textWidth) / 2),
          y: 32,
          size: fontSize,
          font,
          color,
          opacity,
          rotate: rotation,
        });
      } else {
        const rad = (options.rotationDeg * Math.PI) / 180;
        const dx = (textWidth / 2) * Math.cos(rad);
        const dy = (textWidth / 2) * Math.sin(rad);
        page.drawText(text, {
          x: width / 2 - dx,
          y: height / 2 - dy,
          size: fontSize,
          font,
          color,
          opacity,
          rotate: rotation,
        });
      }
    }

    if (logoImage) {
      const targetW = Math.min(width * 0.35, 160);
      const scale = targetW / Math.max(1, logoImage.width);
      const targetH = logoImage.height * scale;
      const y =
        options.position === 'top-center'
          ? height - targetH - 28
          : options.position === 'bottom-center'
            ? 28
            : (height - targetH) / 2;

      page.drawImage(logoImage, {
        x: (width - targetW) / 2,
        y,
        width: targetW,
        height: targetH,
        opacity,
      });
    }
  }

  return doc.save();
}

function encodeAsciiHex(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    out += text.charCodeAt(i).toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripWatermarkStringFromStreamText(streamText: string, target: string): {
  updated: string;
  changed: boolean;
} {
  let updated = streamText;
  const escapedLiteral = escapeRegExp(target);
  const literalRegex = new RegExp(`\\([^()]*${escapedLiteral}[^()]*\\)`, 'gi');
  updated = updated.replace(literalRegex, '()');

  const upperHex = encodeAsciiHex(target.toUpperCase());
  const lowerHex = encodeAsciiHex(target.toLowerCase());
  const exactHex = encodeAsciiHex(target);

  for (const hexNeedle of new Set([exactHex, upperHex, lowerHex])) {
    if (!hexNeedle) continue;
    const hexRegex = new RegExp(`<([0-9a-fA-F]*${hexNeedle}[0-9a-fA-F]*)>`, 'gi');
    updated = updated.replace(hexRegex, '<>');
  }

  return {
    updated,
    changed: updated !== streamText,
  };
}

function bytesToLatin1(bytes: Uint8Array): string {
  let result = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    result += String.fromCharCode(...slice);
  }
  return result;
}

function latin1ToBytes(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

/**
 * Strips annotation/stamp watermarks and matches specified overlay text strings from PDF page streams.
 */
export async function removeWatermarkFromPdf(
  buffer: ArrayBuffer | Uint8Array,
  options: RemoveWatermarkOptions,
): Promise<RemoveWatermarkResult> {
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const target = (options.targetText ?? '').trim();
  let removedAnnotations = 0;
  let cleanedPages = 0;

  for (const page of doc.getPages()) {
    let pageTouched = false;

    if (options.removeAnnotations) {
      const annots = page.node.get(PDFName.of('Annots'));
      if (annots) {
        const resolved = doc.context.lookup(annots);
        if (resolved instanceof PDFArray) {
          removedAnnotations += resolved.size();
        } else {
          removedAnnotations += 1;
        }
        page.node.delete(PDFName.of('Annots'));
        pageTouched = true;
      }

      if (page.node.get(PDFName.of('Watermark'))) {
        page.node.delete(PDFName.of('Watermark'));
        removedAnnotations += 1;
        pageTouched = true;
      }
    }

    if (target) {
      const contentsEntry = page.node.get(PDFName.of('Contents'));
      const refs: PDFRef[] = [];
      if (contentsEntry instanceof PDFRef) {
        refs.push(contentsEntry);
      } else {
        const lookedUp = contentsEntry ? doc.context.lookup(contentsEntry) : undefined;
        if (lookedUp instanceof PDFArray) {
          for (let i = 0; i < lookedUp.size(); i++) {
            const item = lookedUp.get(i);
            if (item instanceof PDFRef) refs.push(item);
          }
        }
      }

      for (const ref of refs) {
        const obj = doc.context.lookup(ref);
        if (!(obj instanceof PDFRawStream)) continue;
        try {
          const decodedBytes = decodePDFRawStream(obj).decode();
          const streamText = bytesToLatin1(decodedBytes);
          const { updated, changed } = stripWatermarkStringFromStreamText(streamText, target);
          if (changed) {
            const cleanedStream = doc.context.flateStream(latin1ToBytes(updated));
            doc.context.assign(ref, cleanedStream);
            pageTouched = true;
          }
        } catch {
          // Leave unsupported stream filters untouched.
        }
      }
    }

    if (pageTouched) {
      cleanedPages += 1;
    }
  }

  const bytes = await doc.save();
  return { bytes, removedAnnotations, cleanedPages };
}

/**
 * Stamps a transparent PNG signature (with optional signer name and date) onto chosen PDF pages.
 */
export async function signPdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: SignPdfOptions,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const sigImg = await doc.embedPng(options.signaturePngBytes);
  const labelFont = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();

  const targetIndices =
    options.pageNumber === 0
      ? pages.map((_, idx) => idx)
      : [Math.min(pages.length - 1, Math.max(0, options.pageNumber - 1))];

  for (const idx of targetIndices) {
    const page = pages[idx];
    const { width, height } = page.getSize();
    const drawW = Math.min(width - 48, Math.max(40, options.widthPt || 150));
    const aspect = sigImg.height / Math.max(1, sigImg.width);
    const drawH = Math.max(18, drawW * aspect);
    const margin = 36;

    let x = width - margin - drawW;
    let y = margin + (options.signerName || options.includeDate ? 18 : 0);

    if (
      typeof options.customXRatio === 'number' &&
      typeof options.customYRatio === 'number' &&
      Number.isFinite(options.customXRatio) &&
      Number.isFinite(options.customYRatio)
    ) {
      x = Math.min(width - 12 - drawW, Math.max(12, options.customXRatio * width - drawW / 2));
      y = Math.min(
        height - 12 - drawH,
        Math.max(12, (1 - options.customYRatio) * height - drawH / 2),
      );
    } else {
      switch (options.position) {
        case 'bottom-left':
          x = margin;
          break;
        case 'bottom-center':
          x = (width - drawW) / 2;
          break;
        case 'center':
          x = (width - drawW) / 2;
          y = (height - drawH) / 2;
          break;
        case 'top-right':
          x = width - margin - drawW;
          y = Math.max(margin, height - margin - drawH);
          break;
        case 'bottom-right':
        default:
          break;
      }
    }

    page.drawImage(sigImg, {
      x,
      y,
      width: drawW,
      height: drawH,
    });

    const footerParts: string[] = [];
    if (options.signerName?.trim()) {
      footerParts.push(`Signed by ${options.signerName.trim()}`);
    }
    if (options.includeDate) {
      footerParts.push(new Date().toISOString().slice(0, 10));
    }

    if (footerParts.length > 0) {
      page.drawText(footerParts.join(' • '), {
        x,
        y: Math.max(12, y - 13),
        size: 8.5,
        font: labelFont,
        color: rgb(0.28, 0.35, 0.43),
      });
    }
  }

  return doc.save();
}

// Pure-TypeScript SHA-256 so synchronous/offline Protect & Unlock encryption works in any JS runtime.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (v: number, n: number) => (v >>> n) | (v << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i], false);
  return out;
}

function deriveStreamXor(payload: Uint8Array, password: string, salt: Uint8Array): Uint8Array {
  const pwdBytes = new TextEncoder().encode(password);
  const seed = new Uint8Array(salt.length + pwdBytes.length);
  seed.set(salt, 0);
  seed.set(pwdBytes, salt.length);
  let blockKey = sha256(seed);
  // Key stretching rounds
  for (let r = 0; r < 64; r++) {
    const next = new Uint8Array(blockKey.length + salt.length);
    next.set(blockKey, 0);
    next.set(salt, blockKey.length);
    blockKey = sha256(next);
  }

  const output = new Uint8Array(payload.length);
  const counterBuf = new Uint8Array(blockKey.length + 4);
  counterBuf.set(blockKey, 0);
  const ctrView = new DataView(counterBuf.buffer);

  let offset = 0;
  let counter = 0;
  while (offset < payload.length) {
    ctrView.setUint32(blockKey.length, counter++, false);
    const pad = sha256(counterBuf);
    const take = Math.min(32, payload.length - offset);
    for (let i = 0; i < take; i++) {
      output[offset + i] = payload[offset + i] ^ pad[i];
    }
    offset += take;
  }
  return output;
}

const LOCK_MAGIC = new Uint8Array([0x50, 0x44, 0x46, 0x54, 0x4c, 0x4b, 0x30, 0x31]); // PDFTLK01
const LOCK_CATALOG_KEY = 'PDFTextLockV1';

/**
 * Protects a PDF with standard PDF password encryption (AES-256 by default, or 128-bit RC4 for
 * very old viewers). `lock-cover` requires the password to open; `metadata-shield` opens without
 * a password but applies owner print/copy permissions. The whole document is kept (bookmarks,
 * forms, attachments, metadata) unless metadata scrubbing is requested.
 */
export async function protectPdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: ProtectPdfOptions,
): Promise<Uint8Array> {
  if (!options.userPassword.trim()) {
    throw new Error('Enter a password to protect this PDF.');
  }
  const algorithm = options.encryption ?? 'aes-256';
  if (algorithm === 'rc4-128') {
    for (const pwd of [options.userPassword, options.ownerPassword ?? '']) {
      const unsupported = findUnsupportedPdfPasswordChars(pwd);
      if (unsupported.length > 0) {
        throw new Error(
          `Password contains characters older PDF viewers can't reliably match (${unsupported.join(' ')}). Use letters, numbers, spaces and common symbols (accented Latin letters like é or ü are fine), or choose AES-256.`,
        );
      }
    }
  }

  const rawBytes = toUint8Array(buffer);
  const srcDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true, updateMetadata: false });
  if (srcDoc.isEncrypted) {
    throw new Error('This PDF is already encrypted. Unlock it first, then protect it with a new password.');
  }
  const mode = options.mode ?? 'lock-cover';

  if (options.scrubMetadata) {
    clearPdfMetadata(srcDoc);
    srcDoc.catalog.delete(PDFName.of('Metadata')); // XMP copy of the same metadata
  }
  if (mode === 'metadata-shield') {
    srcDoc.setKeywords([
      `pdftext-shield:print=${options.allowPrinting ? 'yes' : 'no'}`,
      `pdftext-shield:copy=${options.allowCopying ? 'yes' : 'no'}`,
    ]);
  }

  // Re-save without object streams so every object can be encrypted individually.
  const cleanBytes = await srcDoc.save({ useObjectStreams: false, updateFieldAppearances: false });
  const encDoc = await PDFDocument.load(cleanBytes, { updateMetadata: false });

  // In lock-cover mode an owner password equal to the open password would grant full owner
  // rights to anyone who can open the file, silently voiding the print/copy restrictions.
  // When none is supplied, use a random one: the file still unlocks with the open password.
  return encryptPdfDocument(encDoc, {
    userPassword: mode === 'lock-cover' ? options.userPassword : '',
    ownerPassword:
      mode === 'lock-cover'
        ? options.ownerPassword || generateRandomPassword()
        : options.userPassword,
    permissions: buildPermissionFlags(options),
    algorithm,
  });
}

/**
 * Inspects whether a PDF uses standard PDF `/Encrypt` encryption, a legacy `PDFTextLockV1` envelope, or shield permissions.
 */
export async function inspectPdfSecurity(
  buffer: ArrayBuffer | Uint8Array,
): Promise<PdfSecurityInfo> {
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false });
  const security = parseStandardSecurity(doc);

  if (security) {
    let requiresOpenPassword = true;
    try {
      requiresOpenPassword = !(await authenticateStandardPassword(security, ''));
    } catch {
      // Unsupported or damaged security; Unlock will explain when tried.
    }
    return {
      isPdfTextLocked: requiresOpenPassword,
      isEncryptedOrRestricted: true,
      allowPrinting: (security.p & 4) !== 0,
      allowCopying: (security.p & 16) !== 0,
      encryptionLabel: describePdfEncryption(security),
    };
  }

  const lockEntry = doc.catalog.get(PDFName.of(LOCK_CATALOG_KEY));
  const isPdfTextLocked = Boolean(lockEntry);
  const keywords = doc.getKeywords() ?? '';
  return {
    isPdfTextLocked,
    isEncryptedOrRestricted: isPdfTextLocked || doc.isEncrypted || keywords.includes('pdftext-shield:'),
    allowPrinting: !keywords.includes('print=no'),
    allowCopying: !keywords.includes('copy=no'),
  };
}

/**
 * Unlocks a standard password-protected PDF (RC4, AES-128 or AES-256), legacy `PDFTextLockV1`
 * envelope, or owner-restricted PDF into a clean unencrypted PDF.
 */
export async function unlockPdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  password?: string,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false });
  const security = parseStandardSecurity(doc);

  if (security) {
    assertSupportedSecurity(security);
    const rawPwd = password ?? '';
    const trimmedPwd = rawPwd.trim();
    let auth: PdfAuthResult | null = null;
    for (const candidate of new Set([rawPwd, trimmedPwd, ''])) {
      auth = await authenticateStandardPassword(security, candidate);
      if (auth) break;
    }
    if (!auth) {
      if (!trimmedPwd) {
        throw new Error('This PDF requires a password to unlock.');
      }
      throw new Error('Invalid password for protected PDF.');
    }
    return decryptStandardEncryptedPdf(toUint8Array(buffer), security, auth.fileKey);
  }

  const lockEntry = doc.catalog.get(PDFName.of(LOCK_CATALOG_KEY));

  if (lockEntry) {
    const resolved = doc.context.lookup(lockEntry);
    if (!(resolved instanceof PDFRawStream)) {
      throw new Error('Locked PDF envelope is corrupted.');
    }
    const envelope = decodePDFRawStream(resolved).decode();
    for (let i = 0; i < LOCK_MAGIC.length; i++) {
      if (envelope[i] !== LOCK_MAGIC[i]) {
        throw new Error('Unrecognized lock envelope format.');
      }
    }

    const pwd = (password ?? '').trim();
    if (!pwd) {
      throw new Error('This PDF requires a password to unlock.');
    }

    const saltOffset = LOCK_MAGIC.length;
    const hashOffset = saltOffset + 16;
    const payloadOffset = hashOffset + 32;
    const salt = envelope.subarray(saltOffset, hashOffset);
    const expectedHash = envelope.subarray(hashOffset, payloadOffset);
    const actualHash = sha256(new Uint8Array([...salt, ...new TextEncoder().encode(pwd)]));

    for (let i = 0; i < 32; i++) {
      if (expectedHash[i] !== actualHash[i]) {
        throw new Error('Invalid password for protected PDF.');
      }
    }

    const encryptedPayload = envelope.subarray(payloadOffset);
    return deriveStreamXor(encryptedPayload, pwd, salt);
  }

  const unlockedDoc = await PDFDocument.create();
  const copied = await unlockedDoc.copyPages(doc, doc.getPageIndices());
  for (const page of copied) {
    unlockedDoc.addPage(page);
  }
  return unlockedDoc.save();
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

export type PdfEditFontFamily = 'helvetica' | 'times' | 'courier';
export type PdfStampPreset = 'check' | 'cross' | 'approved' | 'draft' | 'confidential';

export interface PdfEditOperation {
  id: string;
  pageNumber: number;
  kind: 'replace-text' | 'add-text' | 'highlight' | 'whiteout' | 'stamp' | 'image';
  xPt: number;
  yFromTopPt: number;
  widthPt: number;
  heightPt: number;
  text?: string;
  originalText?: string;
  fontSizePt?: number;
  fontFamily?: PdfEditFontFamily;
  isBold?: boolean;
  colorHex?: string;
  backgroundColorHex?: string;
  opacity?: number;
  stampPreset?: PdfStampPreset;
  imageBytes?: Uint8Array;
  imageMimeType?: 'image/png' | 'image/jpeg';
}

export interface PdfFormFieldInfo {
  name: string;
  type: 'text' | 'checkbox' | 'dropdown' | 'option-list' | 'radio';
  value: string | boolean;
  options?: string[];
}

export interface EditPdfOptions {
  operations: PdfEditOperation[];
  formFieldValues?: Record<string, string | boolean>;
  flattenFormFields?: boolean;
}

function toWinAnsiSafeText(input: string): string {
  return input
    .replace(/\u00A0/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '');
}

/**
 * Inspects interactive AcroForm fields embedded inside a PDF document.
 */
export async function inspectPdfFormFields(
  buffer: ArrayBuffer | Uint8Array,
): Promise<PdfFormFieldInfo[]> {
  const doc = await PDFDocument.load(toArrayBuffer(buffer), { ignoreEncryption: true });
  const result: PdfFormFieldInfo[] = [];

  try {
    const form = doc.getForm();
    for (const field of form.getFields()) {
      const name = field.getName();
      if (field instanceof PDFTextField) {
        result.push({ name, type: 'text', value: field.getText() ?? '' });
      } else if (field instanceof PDFCheckBox) {
        result.push({ name, type: 'checkbox', value: field.isChecked() });
      } else if (field instanceof PDFDropdown) {
        result.push({
          name,
          type: 'dropdown',
          value: field.getSelected()[0] ?? '',
          options: field.getOptions(),
        });
      } else if (field instanceof PDFOptionList) {
        result.push({
          name,
          type: 'option-list',
          value: field.getSelected()[0] ?? '',
          options: field.getOptions(),
        });
      } else if (field instanceof PDFRadioGroup) {
        result.push({
          name,
          type: 'radio',
          value: field.getSelected() ?? '',
          options: field.getOptions(),
        });
      }
    }
  } catch {
    return [];
  }

  return result;
}

/**
 * Applies overlay text replacements, new text boxes, highlights, whiteout patches,
 * vector stamps, image inserts, and AcroForm field fills/flattening to a PDF.
 */
export async function editPdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: EditPdfOptions,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(toArrayBuffer(buffer), { ignoreEncryption: true });
  const pages = doc.getPages();

  const helvetica = await doc.embedFont(StandardFonts.Helvetica);
  const helveticaBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const times = await doc.embedFont(StandardFonts.TimesRoman);
  const timesBold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const courier = await doc.embedFont(StandardFonts.Courier);
  const courierBold = await doc.embedFont(StandardFonts.CourierBold);

  const pickFont = (family?: PdfEditFontFamily, isBold?: boolean) => {
    if (family === 'times') return isBold ? timesBold : times;
    if (family === 'courier') return isBold ? courierBold : courier;
    return isBold ? helveticaBold : helvetica;
  };

  if (options.formFieldValues && Object.keys(options.formFieldValues).length > 0) {
    try {
      const form = doc.getForm();
      for (const field of form.getFields()) {
        const name = field.getName();
        if (!(name in options.formFieldValues)) continue;
        const val = options.formFieldValues[name];

        if (field instanceof PDFTextField && typeof val === 'string') {
          field.setText(toWinAnsiSafeText(val));
        } else if (field instanceof PDFCheckBox && typeof val === 'boolean') {
          if (val) field.check();
          else field.uncheck();
        } else if (
          (field instanceof PDFDropdown ||
            field instanceof PDFOptionList ||
            field instanceof PDFRadioGroup) &&
          typeof val === 'string' &&
          val.trim().length > 0
        ) {
          field.select(val);
        }
      }
      if (options.flattenFormFields) {
        form.flatten();
      }
    } catch {
      // Ignore form errors if PDF contains malformed AcroForm dictionaries
    }
  } else if (options.flattenFormFields) {
    try {
      doc.getForm().flatten();
    } catch {
      // No interactive form present
    }
  }

  for (const op of options.operations) {
    const targetPage = pages[op.pageNumber - 1];
    if (!targetPage) continue;
    const { width: pageW, height: pageH } = targetPage.getSize();
    const safeX = Math.max(0, Math.min(pageW - 4, op.xPt));
    const safeW = Math.max(4, op.widthPt);
    const safeH = Math.max(4, op.heightPt);
    const pdfY = Math.max(0, pageH - op.yFromTopPt - safeH);

    if (op.kind === 'whiteout') {
      const { r, g, b } = parseHexColor(op.backgroundColorHex ?? '#ffffff');
      targetPage.drawRectangle({
        x: safeX,
        y: pdfY,
        width: safeW,
        height: safeH,
        color: rgb(r, g, b),
        opacity: 1,
      });
    } else if (op.kind === 'highlight') {
      const { r, g, b } = parseHexColor(op.colorHex ?? '#fde047');
      targetPage.drawRectangle({
        x: safeX,
        y: pdfY,
        width: safeW,
        height: safeH,
        color: rgb(r, g, b),
        opacity: op.opacity ?? 0.38,
      });
    } else if (op.kind === 'replace-text') {
      const fontSize = Math.max(6, Math.min(72, op.fontSizePt ?? 12));
      const descenderPad = Math.max(2, fontSize * 0.25);
      const bg = parseHexColor(op.backgroundColorHex ?? '#ffffff');
      targetPage.drawRectangle({
        x: Math.max(0, safeX - 2),
        y: Math.max(0, pdfY - descenderPad),
        width: Math.max(8, safeW + 4),
        height: Math.max(8, safeH + descenderPad + 2),
        color: rgb(bg.r, bg.g, bg.b),
        opacity: 1,
      });

      const cleanText = toWinAnsiSafeText(op.text ?? '');
      if (cleanText.trim().length > 0) {
        const font = pickFont(op.fontFamily, op.isBold);
        const fg = parseHexColor(op.colorHex ?? '#0f172a');
        const lines = cleanText.split('\n');
        const lineHeight = fontSize * 1.25;
        const firstBaselineY = Math.max(2, pdfY);

        lines.forEach((line, idx) => {
          const baselineY = firstBaselineY - idx * lineHeight;
          if (baselineY < 2) return;
          targetPage.drawText(line, {
            x: safeX,
            y: baselineY,
            size: fontSize,
            font,
            color: rgb(fg.r, fg.g, fg.b),
          });
        });
      }
    } else if (op.kind === 'add-text') {
      const cleanText = toWinAnsiSafeText(op.text ?? '');
      if (!cleanText.trim()) continue;
      const fontSize = Math.max(6, Math.min(72, op.fontSizePt ?? 12));
      const font = pickFont(op.fontFamily, op.isBold);
      const fg = parseHexColor(op.colorHex ?? '#0f172a');
      const lines = cleanText.split('\n');
      const lineHeight = fontSize * 1.25;

      if (op.backgroundColorHex) {
        const bg = parseHexColor(op.backgroundColorHex);
        const measuredMaxW = lines.reduce(
          (max, line) => Math.max(max, font.widthOfTextAtSize(line, fontSize)),
          0,
        );
        const boxW = Math.max(safeW, measuredMaxW + 8);
        const boxH = Math.max(safeH, lines.length * lineHeight + 6);
        targetPage.drawRectangle({
          x: Math.max(0, safeX - 3),
          y: Math.max(0, pageH - op.yFromTopPt - boxH),
          width: boxW,
          height: boxH,
          color: rgb(bg.r, bg.g, bg.b),
          opacity: 1,
        });
      }

      lines.forEach((line, idx) => {
        const baselineY = pageH - op.yFromTopPt - fontSize - idx * lineHeight;
        if (baselineY < 2) return;
        targetPage.drawText(line, {
          x: safeX,
          y: baselineY,
          size: fontSize,
          font,
          color: rgb(fg.r, fg.g, fg.b),
        });
      });
    } else if (op.kind === 'stamp') {
      const preset = op.stampPreset ?? 'check';
      const defaultHex =
        preset === 'check' || preset === 'approved'
          ? '#00bd00'
          : preset === 'cross' || preset === 'confidential'
            ? '#dc2626'
            : '#d97706';
      const { r, g, b } = parseHexColor(op.colorHex ?? defaultHex);
      const color = rgb(r, g, b);
      const thickness = Math.max(2.2, Math.min(safeW, safeH) * 0.12);

      if (preset === 'check') {
        targetPage.drawLine({
          start: { x: safeX + safeW * 0.18, y: pdfY + safeH * 0.45 },
          end: { x: safeX + safeW * 0.42, y: pdfY + safeH * 0.2 },
          thickness,
          color,
        });
        targetPage.drawLine({
          start: { x: safeX + safeW * 0.42, y: pdfY + safeH * 0.2 },
          end: { x: safeX + safeW * 0.85, y: pdfY + safeH * 0.78 },
          thickness,
          color,
        });
      } else if (preset === 'cross') {
        targetPage.drawLine({
          start: { x: safeX + safeW * 0.2, y: pdfY + safeH * 0.2 },
          end: { x: safeX + safeW * 0.8, y: pdfY + safeH * 0.8 },
          thickness,
          color,
        });
        targetPage.drawLine({
          start: { x: safeX + safeW * 0.8, y: pdfY + safeH * 0.2 },
          end: { x: safeX + safeW * 0.2, y: pdfY + safeH * 0.8 },
          thickness,
          color,
        });
      } else {
        const label = preset.toUpperCase();
        const badgeSize = Math.max(8, Math.min(18, Math.round(safeH * 0.48)));
        const textW = helveticaBold.widthOfTextAtSize(label, badgeSize);
        const boxW = Math.max(safeW, textW + 18);
        const boxH = Math.max(safeH, badgeSize + 12);
        const boxY = Math.max(0, pageH - op.yFromTopPt - boxH);

        targetPage.drawRectangle({
          x: safeX,
          y: boxY,
          width: boxW,
          height: boxH,
          color,
          opacity: 0.12,
          borderColor: color,
          borderWidth: 1.8,
        });
        targetPage.drawText(label, {
          x: safeX + (boxW - textW) / 2,
          y: boxY + (boxH - badgeSize) / 2 + 2,
          size: badgeSize,
          font: helveticaBold,
          color,
        });
      }
    } else if (op.kind === 'image' && op.imageBytes) {
      const embeddedImg =
        op.imageMimeType === 'image/jpeg'
          ? await doc.embedJpg(op.imageBytes)
          : await doc.embedPng(op.imageBytes);
      targetPage.drawImage(embeddedImg, {
        x: safeX,
        y: pdfY,
        width: Math.max(12, safeW),
        height: Math.max(12, safeH),
      });
    }
  }

  return doc.save();
}

export interface PdfNoteItem {
  id: string;
  pageNumber: number;
  xPt: number;
  yFromTopPt: number;
  author: string;
  title: string;
  contents: string;
  colorHex: string;
  createdAt: string;
  isExistingPdfAnnot?: boolean;
}

export interface SavePdfNotesOptions {
  notes: PdfNoteItem[];
  replaceExistingNotes?: boolean;
  burnVisiblePinBadges?: boolean;
}

function rgbArrayToHex(colorArr: PDFArray | undefined, fallback = '#aaff7f'): string {
  if (!colorArr || colorArr.size() < 3) return fallback;
  const c0 = colorArr.get(0);
  const c1 = colorArr.get(1);
  const c2 = colorArr.get(2);
  if (
    !(c0 instanceof PDFNumber) ||
    !(c1 instanceof PDFNumber) ||
    !(c2 instanceof PDFNumber)
  ) {
    return fallback;
  }
  const toHexByte = (v: number) =>
    Math.min(255, Math.max(0, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHexByte(c0.asNumber())}${toHexByte(c1.asNumber())}${toHexByte(c2.asNumber())}`;
}

function decodePdfTextField(obj: unknown): string {
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    return obj.decodeText();
  }
  return '';
}

function toPdfDateString(isoOrRaw?: string): string {
  const trimmed = (isoOrRaw || '').trim();
  if (/^D:\d{8}/.test(trimmed)) return trimmed;
  const dt = trimmed ? new Date(trimmed) : new Date();
  const safe = Number.isNaN(dt.getTime()) ? new Date() : dt;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return (
    `D:${safe.getUTCFullYear()}${pad2(safe.getUTCMonth() + 1)}${pad2(safe.getUTCDate())}` +
    `${pad2(safe.getUTCHours())}${pad2(safe.getUTCMinutes())}${pad2(safe.getUTCSeconds())}Z`
  );
}

function fromPdfDateString(raw: string): string {
  const trimmed = raw.trim();
  const match = /^D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?/.exec(trimmed);
  if (match) {
    const [, y, m, d, hh = '00', mm = '00', ss = '00'] = match;
    return `${y}-${m}-${d}T${hh}:${mm}:${ss}.000Z`;
  }
  return trimmed;
}

/**
 * Extracts standard PDF sticky note / comment annotations (`/Annots`) from every page.
 */
export async function extractPdfNotes(
  buffer: ArrayBuffer | Uint8Array,
): Promise<PdfNoteItem[]> {
  const doc = await PDFDocument.load(toArrayBuffer(buffer), { ignoreEncryption: true });
  const pages = doc.getPages();
  const notes: PdfNoteItem[] = [];

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const pageNumber = i + 1;
    const { width: pageW, height: pageH } = page.getSize();
    const annotsEntry = page.node.get(PDFName.of('Annots'));
    if (!annotsEntry) continue;

    const resolvedAnnots = doc.context.lookup(annotsEntry);
    if (!(resolvedAnnots instanceof PDFArray)) continue;

    for (let j = 0; j < resolvedAnnots.size(); j++) {
      const dict = doc.context.lookup(resolvedAnnots.get(j));
      if (!(dict instanceof PDFDict)) continue;

      const subtype = dict.get(PDFName.of('Subtype'));
      const subtypeStr = subtype instanceof PDFName ? subtype.asString() : '';
      if (
        subtypeStr === '/Popup' ||
        subtypeStr === '/Link' ||
        subtypeStr === '/Widget' ||
        subtypeStr === '/Watermark'
      ) {
        continue;
      }

      const contents = decodePdfTextField(doc.context.lookup(dict.get(PDFName.of('Contents'))));
      if (!contents.trim()) continue;

      const author = decodePdfTextField(doc.context.lookup(dict.get(PDFName.of('T')))) || 'Reviewer';
      const title =
        decodePdfTextField(doc.context.lookup(dict.get(PDFName.of('Subj')))) ||
        `Note on Page ${pageNumber}`;
      const rawDate = decodePdfTextField(doc.context.lookup(dict.get(PDFName.of('M'))));
      const createdAt = rawDate ? fromPdfDateString(rawDate) : '';
      const id =
        decodePdfTextField(doc.context.lookup(dict.get(PDFName.of('NM')))) ||
        `pdf-annot-${pageNumber}-${j}`;

      let xPt = 36;
      let yFromTopPt = 36;
      const rectObj = doc.context.lookup(dict.get(PDFName.of('Rect')));
      if (rectObj instanceof PDFArray && rectObj.size() >= 4) {
        const vals = [0, 1, 2, 3].map((idx) => {
          const item = rectObj.get(idx);
          return item instanceof PDFNumber ? item.asNumber() : 0;
        });
        const minX = Math.min(vals[0], vals[2]);
        const maxY = Math.max(vals[1], vals[3]);
        xPt = Math.max(0, Math.min(Math.max(0, pageW - 20), minX));
        yFromTopPt = Math.max(0, Math.min(Math.max(0, pageH - 20), pageH - maxY));
      }

      const colorObj = doc.context.lookup(dict.get(PDFName.of('C')));
      const colorHex = rgbArrayToHex(colorObj instanceof PDFArray ? colorObj : undefined);

      notes.push({
        id,
        pageNumber,
        xPt,
        yFromTopPt,
        author,
        title,
        contents,
        colorHex,
        createdAt,
        isExistingPdfAnnot: true,
      });
    }
  }

  return notes;
}

/**
 * Writes ISO 32000 standard `/Subtype /Text` sticky-note annotations into the PDF's
 * `/Annots` arrays so comments remain visible and editable in Chrome, Okular, Acrobat,
 * and Master PDF Editor, with optional visible numbered callout badges.
 */
export async function savePdfWithNotes(
  buffer: ArrayBuffer | Uint8Array,
  options: SavePdfNotesOptions,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(toArrayBuffer(buffer), { ignoreEncryption: true });
  const pages = doc.getPages();
  const helveticaBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const validNotes = options.notes
    .filter((n) => n.contents.trim().length > 0)
    .slice()
    .sort((a, b) => a.pageNumber - b.pageNumber || a.yFromTopPt - b.yFromTopPt);

  const noteNumberById = new Map<string, number>();
  validNotes.forEach((n, idx) => noteNumberById.set(n.id, idx + 1));

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const pageNumber = i + 1;
    const { width: pageW, height: pageH } = page.getSize();

    const nextAnnots = doc.context.obj([]);
    const existingAnnotsEntry = page.node.get(PDFName.of('Annots'));
    if (existingAnnotsEntry) {
      const resolved = doc.context.lookup(existingAnnotsEntry);
      if (resolved instanceof PDFArray) {
        for (let j = 0; j < resolved.size(); j++) {
          const item = resolved.get(j);
          const dict = doc.context.lookup(item);
          if (options.replaceExistingNotes !== false && dict instanceof PDFDict) {
            const subtype = dict.get(PDFName.of('Subtype'));
            const subtypeStr = subtype instanceof PDFName ? subtype.asString() : '';
            if (subtypeStr === '/Text' || subtypeStr === '/Popup') {
              continue;
            }
          }
          nextAnnots.push(item);
        }
      }
    }

    const pageNotes = validNotes.filter((n) => n.pageNumber === pageNumber);
    for (const note of pageNotes) {
      const noteIndex = noteNumberById.get(note.id) ?? 1;
      const x1 = Math.max(6, Math.min(Math.max(6, pageW - 28), note.xPt));
      const y2 = Math.max(28, Math.min(Math.max(28, pageH - 6), pageH - note.yFromTopPt));
      const x2 = x1 + 22;
      const y1 = y2 - 22;
      const { r, g, b } = parseHexColor(note.colorHex || '#aaff7f');
      const pdfDate = toPdfDateString(note.createdAt);

      const borderR = Math.max(0, r * 0.55);
      const borderG = Math.max(0, g * 0.55);
      const borderB = Math.max(0, b * 0.55);
      const apContent = [
        'q',
        '1 w',
        '1 J',
        '1 j',
        `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`,
        `${borderR.toFixed(3)} ${borderG.toFixed(3)} ${borderB.toFixed(3)} RG`,
        '2 6 18 14 re',
        'B',
        '6 6 m',
        '5 2 l',
        '10 6 l',
        'B',
        '0.22 0.26 0.22 RG',
        '1.15 w',
        '5.5 16 m 16.5 16 l S',
        '5.5 13 m 16.5 13 l S',
        '5.5 10 m 13 10 l S',
        'Q',
      ].join('\n');
      const apStream = doc.context.flateStream(apContent, {
        Type: 'XObject',
        Subtype: 'Form',
        FormType: 1,
        BBox: [0, 0, 22, 22],
        Resources: doc.context.obj({}),
      });
      const apStreamRef = doc.context.register(apStream);

      const annotDict = doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Text'),
        P: page.ref,
        Rect: [x1, y1, x2, y2],
        Contents: PDFHexString.fromText(note.contents),
        T: PDFHexString.fromText(note.author || 'Reader'),
        Subj: PDFHexString.fromText(note.title || `Note #${noteIndex}`),
        Name: PDFName.of('Comment'),
        C: [r, g, b],
        CA: 0.95,
        F: 4,
        Open: false,
        CreationDate: PDFString.of(pdfDate),
        M: PDFString.of(pdfDate),
        NM: PDFString.of(note.id),
        AP: doc.context.obj({ N: apStreamRef }),
      });

      const annotRef = doc.context.register(annotDict);
      const popX1 = Math.min(Math.max(12, x2 + 6), Math.max(12, pageW - 190));
      const popY2 = Math.max(90, y2);
      const popupDict = doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Popup'),
        Parent: annotRef,
        Rect: [popX1, popY2 - 80, Math.min(pageW - 6, popX1 + 180), popY2],
        Open: false,
        F: 28,
      });
      const popupRef = doc.context.register(popupDict);
      annotDict.set(PDFName.of('Popup'), popupRef);

      nextAnnots.push(annotRef);
      nextAnnots.push(popupRef);

      if (options.burnVisiblePinBadges) {
        const label = String(noteIndex);
        const isLight = r * 0.299 + g * 0.587 + b * 0.114 > 0.6;
        const ink = isLight ? rgb(0.12, 0.16, 0.12) : rgb(1, 1, 1);
        page.drawRectangle({
          x: x1,
          y: y1 + 3,
          width: 16,
          height: 16,
          color: rgb(r, g, b),
          borderColor: ink,
          borderWidth: 1,
        });
        const labelW = helveticaBold.widthOfTextAtSize(label, 9);
        page.drawText(label, {
          x: x1 + (16 - labelW) / 2,
          y: y1 + 7.5,
          size: 9,
          font: helveticaBold,
          color: ink,
        });
      }
    }

    if (nextAnnots.size() > 0) {
      page.node.set(PDFName.of('Annots'), nextAnnots);
    } else {
      page.node.delete(PDFName.of('Annots'));
    }
  }

  return doc.save();
}

/**
 * Formats extracted/created PDF notes into Wiki Markdown or Plain Text grouped by page.
 */
export function formatPdfNotesDigest(
  fileName: string,
  notes: PdfNoteItem[],
  format: 'md' | 'txt',
): string {
  const sorted = notes
    .filter((n) => n.contents.trim().length > 0)
    .slice()
    .sort((a, b) => a.pageNumber - b.pageNumber || a.yFromTopPt - b.yFromTopPt);

  if (sorted.length === 0) {
    return format === 'md'
      ? `# Notes: ${fileName}\n\n_No notes recorded._\n`
      : `Notes: ${fileName}\n\nNo notes recorded.\n`;
  }

  const lines: string[] = [];
  if (format === 'md') {
    lines.push(`# PDF Notes — ${fileName}`);
    lines.push('');
  } else {
    lines.push(`PDF NOTES — ${fileName}`);
    lines.push('='.repeat(Math.min(60, 12 + fileName.length)));
    lines.push('');
  }

  let currentPage = -1;
  sorted.forEach((note, idx) => {
    if (note.pageNumber !== currentPage) {
      currentPage = note.pageNumber;
      if (format === 'md') {
        lines.push(`## Page ${currentPage}`);
        lines.push('');
      } else {
        lines.push(`--- Page ${currentPage} ---`);
      }
    }

    const num = idx + 1;
    const title = note.title.trim() || `Note #${num}`;
    const author = note.author.trim() || 'Reader';
    const datePart = note.createdAt ? ` • ${note.createdAt.slice(0, 10)}` : '';

    if (format === 'md') {
      lines.push(`### ${num}. ${title}`);
      lines.push(`*${author}${datePart}*`);
      lines.push('');
      lines.push(note.contents.trim());
      lines.push('');
    } else {
      lines.push(`[#${num}] ${title} (${author}${datePart})`);
      lines.push(note.contents.trim());
      lines.push('');
    }
  });

  return lines.join('\n').trimEnd() + '\n';
}
