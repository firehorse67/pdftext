/** Watermark PDF: add text/logo watermarks, and detect and remove them. */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  type PDFPage,
  PDFRawStream,
  PDFRef,
  StandardFonts,
  decodePDFRawStream,
  rgb,
} from '@cantoo/pdf-lib';
import { drawInDisplaySpace } from './displaySpace';
import { parseHexColor } from './shared';
import { TextFonts } from './textFonts';

export type WatermarkPosition = 'center-diagonal' | 'tiled' | 'top-center' | 'bottom-center';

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

/**
 * Applies text and/or PNG logo watermarks across every page of a PDF document.
 */
export async function applyWatermarkToPdf(
  buffer: ArrayBuffer | Uint8Array,
  options: WatermarkOptions,
): Promise<Uint8Array> {
  const rawText = options.text.trim();
  if (!rawText && !options.logoPngBytes) {
    throw new Error('Enter watermark text or upload a PNG watermark logo.');
  }

  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const fonts = new TextFonts(doc, font);
  const text = (await fonts.prepare(rawText, 'The watermark text', true)).replace(/\n/g, ' ');
  const logoImage = options.logoPngBytes ? await doc.embedPng(options.logoPngBytes) : null;
  const { r, g, b } = parseHexColor(options.colorHex);
  const color = rgb(r, g, b);
  const opacity = Math.min(1, Math.max(0.05, options.opacity));
  const fontSize = Math.max(8, Math.min(120, options.fontSize || 42));
  const rotationDeg = options.rotationDeg || 0;

  for (const page of doc.getPages()) {
    await drawInDisplaySpace(page, ({ width, height }) => {
      if (text) {
        const textWidth = fonts.widthOf(text, font, fontSize, true);
        if (options.position === 'tiled') {
          const cols = [width * 0.18, width * 0.5, width * 0.82];
          const rows = [height * 0.2, height * 0.5, height * 0.8];
          for (const cx of cols) {
            for (const cy of rows) {
              fonts.drawLine(page, text, {
                bold: true,
                x: Math.max(12, cx - textWidth * 0.45),
                y: cy,
                size: Math.max(12, fontSize * 0.72),
                font,
                color,
                opacity,
                rotationDeg,
              });
            }
          }
        } else if (options.position === 'top-center') {
          fonts.drawLine(page, text, {
            bold: true,
            x: Math.max(16, (width - textWidth) / 2),
            y: Math.max(24, height - fontSize - 32),
            size: fontSize,
            font,
            color,
            opacity,
            rotationDeg,
          });
        } else if (options.position === 'bottom-center') {
          fonts.drawLine(page, text, {
            bold: true,
            x: Math.max(16, (width - textWidth) / 2),
            y: 32,
            size: fontSize,
            font,
            color,
            opacity,
            rotationDeg,
          });
        } else {
          const rad = (options.rotationDeg * Math.PI) / 180;
          const dx = (textWidth / 2) * Math.cos(rad);
          const dy = (textWidth / 2) * Math.sin(rad);
          fonts.drawLine(page, text, {
            bold: true,
            x: width / 2 - dx,
            y: height / 2 - dy,
            size: fontSize,
            font,
            color,
            opacity,
            rotationDeg,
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
    });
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

function stripWatermarkStringFromStreamText(
  streamText: string,
  target: string,
): {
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

/** Removes Watermark and Stamp annotations (and their popups), leaving links, forms and comments. */
function removeWatermarkAnnotations(page: PDFPage): number {
  const annots = page.node.lookup(PDFName.of('Annots'));
  if (!(annots instanceof PDFArray)) return 0;
  const removedDicts = new Set<unknown>();
  for (let i = annots.size() - 1; i >= 0; i--) {
    const annot = annots.lookup(i);
    if (!(annot instanceof PDFDict)) continue;
    const subtype = annot.lookup(PDFName.of('Subtype'));
    if (subtype === PDFName.of('Watermark') || subtype === PDFName.of('Stamp')) {
      removedDicts.add(annot);
      annots.remove(i);
    }
  }
  for (let i = annots.size() - 1; i >= 0; i--) {
    const annot = annots.lookup(i);
    if (annot instanceof PDFDict && removedDicts.has(annot.lookup(PDFName.of('Parent')))) {
      annots.remove(i);
    }
  }
  return removedDicts.size;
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
      const removed = removeWatermarkAnnotations(page);
      if (removed > 0) {
        removedAnnotations += removed;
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
