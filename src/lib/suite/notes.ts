/** PDF notes: reads and writes standard /Text sticky-note annotations, and note digests. */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  rgb,
} from '@cantoo/pdf-lib';
import { drawInDisplaySpace, getDisplaySpace, rectFromPage, rectToPage } from './displaySpace';
import { parseHexColor, toArrayBuffer } from './shared';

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
  /**
   * Set for comments that belong to other markup, e.g. 'Highlight' or 'FreeText'. These are
   * shown but read-only: saving leaves the original annotation as it is.
   */
  markupType?: string;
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
  if (!(c0 instanceof PDFNumber) || !(c1 instanceof PDFNumber) || !(c2 instanceof PDFNumber)) {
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
export async function extractPdfNotes(buffer: ArrayBuffer | Uint8Array): Promise<PdfNoteItem[]> {
  const doc = await PDFDocument.load(toArrayBuffer(buffer), { ignoreEncryption: true });
  const pages = doc.getPages();
  const notes: PdfNoteItem[] = [];

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const pageNumber = i + 1;
    const { width: pageW, height: pageH, toPage } = getDisplaySpace(page);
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

      const author =
        decodePdfTextField(doc.context.lookup(dict.get(PDFName.of('T')))) || 'Reviewer';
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
          const item = rectObj.lookup(idx);
          return item instanceof PDFNumber ? item.asNumber() : 0;
        });
        const [minX, , , maxY] = rectFromPage([vals[0], vals[1], vals[2], vals[3]], toPage);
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
        ...(subtypeStr === '/Text' ? {} : { markupType: subtypeStr.slice(1) }),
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
    const { width: pageW, height: pageH, toPage } = getDisplaySpace(page);

    const nextAnnots = doc.context.obj([]);
    const existingAnnotsEntry = page.node.get(PDFName.of('Annots'));
    if (existingAnnotsEntry) {
      const resolved = doc.context.lookup(existingAnnotsEntry);
      if (resolved instanceof PDFArray) {
        const existing = Array.from({ length: resolved.size() }, (_, j) => ({
          item: resolved.get(j),
          dict: resolved.lookup(j),
        }));
        // Sticky notes are rewritten below from `options.notes`; everything else is kept,
        // including highlights with comments and their popups.
        const replaced = new Set<unknown>();
        if (options.replaceExistingNotes !== false) {
          for (const { dict } of existing) {
            if (
              dict instanceof PDFDict &&
              dict.lookup(PDFName.of('Subtype')) === PDFName.of('Text') &&
              decodePdfTextField(dict.lookup(PDFName.of('Contents'))).trim()
            ) {
              replaced.add(dict);
            }
          }
        }
        for (const { item, dict } of existing) {
          if (replaced.has(dict)) continue;
          if (dict instanceof PDFDict && replaced.has(dict.lookup(PDFName.of('Parent')))) continue;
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

      if (!note.markupType) {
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
          // Keeps the icon upright on rotated pages.
          Matrix: [...toPage.slice(0, 4), 0, 0],
          Resources: doc.context.obj({}),
        });
        const apStreamRef = doc.context.register(apStream);

        const annotDict = doc.context.obj({
          Type: PDFName.of('Annot'),
          Subtype: PDFName.of('Text'),
          P: page.ref,
          Rect: rectToPage([x1, y1, x2, y2], toPage),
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
          NM: PDFHexString.fromText(note.id),
          AP: doc.context.obj({ N: apStreamRef }),
        });

        const annotRef = doc.context.register(annotDict);
        const popX1 = Math.min(Math.max(12, x2 + 6), Math.max(12, pageW - 190));
        const popY2 = Math.max(90, y2);
        const popupDict = doc.context.obj({
          Type: PDFName.of('Annot'),
          Subtype: PDFName.of('Popup'),
          Parent: annotRef,
          Rect: rectToPage([popX1, popY2 - 80, Math.min(pageW - 6, popX1 + 180), popY2], toPage),
          Open: false,
          F: 28,
        });
        const popupRef = doc.context.register(popupDict);
        annotDict.set(PDFName.of('Popup'), popupRef);

        nextAnnots.push(annotRef);
        nextAnnots.push(popupRef);
      }

      if (options.burnVisiblePinBadges) {
        const label = String(noteIndex);
        const isLight = r * 0.299 + g * 0.587 + b * 0.114 > 0.6;
        const ink = isLight ? rgb(0.12, 0.16, 0.12) : rgb(1, 1, 1);
        await drawInDisplaySpace(page, () => {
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
