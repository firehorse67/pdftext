/** Sign PDF: stamps a signature image with optional signer name and date. */
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';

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
