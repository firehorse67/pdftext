/** Page numbers: draws formatted page labels onto PDF pages. */
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { drawInDisplaySpace } from './displaySpace';

export type PageNumberPosition =
  'bottom-center' | 'bottom-right' | 'bottom-left' | 'top-center' | 'top-right' | 'top-left';

export type PageNumberFormat = 'n' | 'page-n' | 'n-of-total' | 'page-n-of-total';

export interface PageNumberOptions {
  position: PageNumberPosition;
  format: PageNumberFormat;
  startNumber: number;
  fontSize: number;
  marginPt: number;
  skipFirstPage?: boolean;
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
    await drawInDisplaySpace(page, ({ width, height }) => {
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
    });
  }

  return doc.save();
}
