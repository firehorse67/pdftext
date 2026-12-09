import { PDFDocument, StandardFonts, type PDFPage } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { extractDocumentLayout, formatExtractedLayout, parsePageRange } from '../pdfToTextEngine';

// Invented data only.
type Draw = (
  text: string,
  x: number,
  y: number,
  options?: { bold?: boolean; right?: boolean },
) => void;

/** Lays out pages drawn by `drawPage`, with 10pt text placed by its left or right edge. */
async function layoutOf(
  pageCount: number,
  drawPage: (draw: Draw, n: number, page: PDFPage) => void,
) {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let n = 1; n <= pageCount; n++) {
    const page = doc.addPage([595, 842]);
    const draw: Draw = (text, x, y, { bold, right } = {}) => {
      const font = bold ? boldFont : regular;
      const left = right ? x - font.widthOfTextAtSize(text, 10) : x;
      page.drawText(text, { x: left, y, size: 10, font });
    };
    drawPage(draw, n, page);
  }
  return extractDocumentLayout((await doc.save()).slice().buffer as ArrayBuffer);
}

const markdown = (rows: string[][]) =>
  rows
    .flatMap((row, i) => {
      const line = `| ${row.join(' | ')} |`;
      return i === 0 ? [line, `| ${row.map(() => '---').join(' | ')} |`] : [line];
    })
    .join('\n');

describe('figures in other layouts', () => {
  it('keeps right-aligned bank amounts in their columns when cells are blank', async () => {
    const rows = [
      ['Date', 'Details', 'Debit', 'Credit', 'Balance'],
      ['1 Jul', 'Opening balance', '', '', '500.00'],
      ['3 Jul', 'Card purchase', '42.10', '', '457.90'],
      ['5 Jul', 'Salary', '', '1,900.00', '2,357.90'],
      ['9 Jul', 'Reversal', '(3.00)', '', '2,360.90'],
    ];
    const layout = await layoutOf(1, (draw) =>
      rows.forEach((row, i) =>
        row.forEach((cell, col) => {
          const options = { bold: i === 0, right: col > 1 };
          if (cell) draw(cell, [64, 120, 350, 430, 510][col], 690 - i * 14, options);
        }),
      ),
    );
    expect(formatExtractedLayout(layout, { outputFormat: 'md' }).text).toBe(markdown(rows));
  });

  it('keeps rows in the page margins and joins a table continued on the next page', async () => {
    const header = ['Item', 'Amount', 'Units'];
    const rowsFor = (n: number) =>
      [0, 1, 2, 3, 4].map((i) => [`Item ${n}${i}`, `${n}0${i}.25`, `${n + i}`]);
    const layout = await layoutOf(2, (draw, n) => {
      draw('Acme Pty Ltd', 64, 820);
      draw(`Page ${n} of 2`, 500, 820);
      [header, ...rowsFor(n)].forEach((row, i) =>
        row.forEach((cell, col) =>
          draw(cell, [64, 330, 450][col], 795 - i * 16, { bold: i === 0 }),
        ),
      );
    });
    expect(formatExtractedLayout(layout, { outputFormat: 'md' }).text).toBe(
      markdown([header, ...rowsFor(1), ...rowsFor(2)]),
    );
  });

  it('keeps labels and amounts that recur on every page', async () => {
    const layout = await layoutOf(3, (draw, n) => {
      draw('Opening balance', 64, 650);
      draw(`$${n},210.40`, 330, 650);
      draw('Closing balance', 64, 632);
      draw(`$${n},310.40`, 330, 632);
      draw('Amount due', 64, 400);
      draw(`$${n}2.25`, 330, 400);
    });
    const { text } = formatExtractedLayout(layout);
    for (const n of [1, 2, 3]) {
      expect(text).toContain(`Opening balance $${n},210.40`);
      expect(text).toContain(`Closing balance $${n},310.40`);
      expect(text).toContain(`Amount due $${n}2.25`);
    }
  });

  it('keeps an amount in a box, and loose numbers on a page with no chart', async () => {
    const layout = await layoutOf(1, (draw, _n, page) => {
      page.drawRectangle({ x: 60, y: 600, width: 250, height: 60, borderWidth: 1 });
      draw('Amount due', 70, 635);
      draw('$12.25', 70, 615);
      draw('Budget years covered', 64, 400);
      draw('2024 2025 2026', 64, 386);
    });
    const { text } = formatExtractedLayout(layout);
    expect(text).toContain('Amount due');
    expect(text).toContain('$12.25');
    expect(text).toContain('2024 2025 2026');
  });

  it('keeps text beside and straight after a table out of its rows', async () => {
    const rows = [
      ['Component', 'Cash', 'Taxable'],
      ['Interest', '12.25', '12.25'],
      ['Rent', '40.00', '40.00'],
    ];
    const layout = await layoutOf(1, (draw) => {
      rows.forEach((row, i) =>
        row.forEach((cell, col) => draw(cell, [64, 220, 300][col], 690 - i * 18)),
      );
      draw('Call our team', 420, 683);
      draw('on weekdays.', 420, 670);
      draw('See the notes.', 64, 640);
    });
    expect(formatExtractedLayout(layout, { outputFormat: 'md' }).text).toBe(
      [markdown(rows), 'Call our team on weekdays.', 'See the notes.'].join('\n\n'),
    );
  });
});

it('recognises bold text by the real font name', async () => {
  const layout = await layoutOf(1, (draw) => {
    draw('Summary', 64, 700, { bold: true });
    draw('This paragraph is the same size as the heading above it.', 64, 686);
  });
  expect(layout.pages[0].items.map((item) => item.isBold)).toEqual([true, false]);
});

it('reads backwards page ranges, and selects nothing when no page matches', () => {
  expect([...parsePageRange('5-3', 8)]).toEqual([3, 4, 5]);
  expect([...parsePageRange('99', 8)]).toEqual([]);
  expect([...parsePageRange('', 2)]).toEqual([1, 2]);
});
