/** Small helpers shared by the tool engines. */
import type { PDFDocument } from '@cantoo/pdf-lib';

export function toUint8Array(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

export function toArrayBuffer(input: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (input instanceof ArrayBuffer) return input.slice(0);
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  return copy.buffer;
}

export function sanitizeBaseName(baseFileName?: string): string {
  const cleaned = (baseFileName ?? 'document').replace(/\.pdf$/i, '').trim();
  return cleaned || 'document';
}

export function clearPdfMetadata(doc: PDFDocument): void {
  doc.setTitle('');
  doc.setAuthor('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.setProducer('');
  doc.setCreator('');
}

export function parseHexColor(colorHex: string): { r: number; g: number; b: number } {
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
