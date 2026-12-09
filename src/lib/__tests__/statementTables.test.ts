import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { extractDocumentLayout, formatExtractedLayout } from '../pdfToTextEngine';

// Invented data only.
type TableStyle = 'plain' | 'ruled' | 'shaded';
type Row = [label: string, ...amounts: string[]];

const PAGE_HEIGHT = 842;
const COLUMN_XS = [64, 330, 450];
const ROW_HEIGHT = 18;
const HEADER: Row = ['Component', 'Cash ($)', 'Taxable ($)'];
const ROWS: Row[] = [
  ['Australian Income'],
  ['Dividends franked', '120.50', '172.14'],
  ['Dividends unfranked', '45.10', '45.10'],
  ['Interest', '12.25', '12.25'],
  ['Capital Gains'],
  ['Discounted gains', '210.00', '105.00'],
  ['Other gains', '30.00', '30.00'],
  ['Foreign Income'],
  ['Foreign dividends', '200.00', '111.10'],
  ['Total distribution', '617.85', '475.59'],
];
const SECTIONS = ROWS.filter((row) => row.length === 1).map(([label]) => label);
const AMOUNT_ROWS = ROWS.filter((row) => row.length > 1);
const PROSE = 'Keep this statement with your records for the year it covers.';

async function statementLayout(style: TableStyle) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, PAGE_HEIGHT]);
  page.drawText('Annual Tax Statement', { x: 64, y: 742, size: 16, font: bold });
  page.drawText('Holder: Jo Citizen', { x: 64, y: 718, size: 10, font });

  const tableRows = [HEADER, ...ROWS];
  tableRows.forEach((row, rowIdx) => {
    const y = 690 - rowIdx * ROW_HEIGHT;
    const isEmphasised = rowIdx === 0 || row.length === 1;
    if (style === 'ruled') {
      [...COLUMN_XS, 540].slice(0, -1).forEach((x, colIdx) => {
        const right = [...COLUMN_XS, 540][colIdx + 1];
        page.drawRectangle({
          x: x - 4,
          y: y - 5,
          width: right - x,
          height: ROW_HEIGHT,
          borderColor: rgb(0, 0, 0),
          borderWidth: 0.5,
        });
      });
    } else if (style === 'shaded' && isEmphasised) {
      page.drawRectangle({
        x: 60,
        y: y - 5,
        width: 476,
        height: ROW_HEIGHT,
        color: rgb(0.9, 0.9, 0.9),
      });
    }
    row.forEach((cell, colIdx) => {
      page.drawText(cell, { x: COLUMN_XS[colIdx], y, size: 10, font: isEmphasised ? bold : font });
    });
  });
  page.drawText(PROSE, { x: 64, y: 690 - tableRows.length * ROW_HEIGHT - 20, size: 10, font });

  const bytes = await doc.save();
  return extractDocumentLayout(bytes.slice().buffer as ArrayBuffer);
}

describe.each<TableStyle>(['plain', 'ruled', 'shaded'])('%s statement table', (style) => {
  describe.each([true, false])('with the chart filter set to %s', (skipChartsAndFigures) => {
    it('keeps each amount beside its label in Markdown', async () => {
      const { text } = formatExtractedLayout(await statementLayout(style), {
        outputFormat: 'md',
        skipChartsAndFigures,
      });
      const lines = text.split('\n');
      for (const row of AMOUNT_ROWS) expect(lines).toContain(`| ${row.join(' | ')} |`);
    });

    it('keeps each amount beside its label in plain text', async () => {
      const { text } = formatExtractedLayout(await statementLayout(style), {
        outputFormat: 'txt',
        skipChartsAndFigures,
      });
      const lines = text.split('\n');
      for (const row of AMOUNT_ROWS) expect(lines).toContain(row.join(' '));
    });

    it('keeps section headings on their own row', async () => {
      const layout = await statementLayout(style);
      const md = formatExtractedLayout(layout, { outputFormat: 'md', skipChartsAndFigures });
      const txt = formatExtractedLayout(layout, { outputFormat: 'txt', skipChartsAndFigures });
      for (const section of SECTIONS) {
        expect(md.text.split('\n')).toContain(`| ${section} |  |  |`);
        expect(txt.text.split('\n')).toContain(section);
      }
    });

    it('keeps the title and holder line out of the table header', async () => {
      const { text } = formatExtractedLayout(await statementLayout(style), {
        outputFormat: 'md',
        skipChartsAndFigures,
      });
      const lines = text.split('\n');
      expect(lines).toContain('## Annual Tax Statement');
      expect(lines).toContain('Holder: Jo Citizen');
      expect(lines).toContain(`| ${HEADER.join(' | ')} |`);
      expect(lines).toContain(PROSE);
    });
  });
});

describe('charts', () => {
  it.each(['md', 'txt'] as const)('still strips axis labels and bar values in %s', async (fmt) => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, PAGE_HEIGHT]);
    const before = 'The chart below compares the number of visits in each quarter of the year.';
    const after = 'Visits rose steadily, and the final quarter was the busiest of the whole year.';
    page.drawText(before, { x: 64, y: 740, size: 10, font });
    page.drawRectangle({
      x: 100,
      y: 480,
      width: 320,
      height: 180,
      borderColor: rgb(0, 0, 0),
      borderWidth: 0.5,
    });
    ['0', '50', '100', '150'].forEach((tick, i) => {
      page.drawText(tick, { x: 78, y: 480 + i * 50, size: 8, font });
    });
    [72, 94, 118, 143].forEach((value, i) => {
      const x = 125 + i * 75;
      page.drawRectangle({ x, y: 480, width: 40, height: value, color: rgb(0.3, 0.5, 0.8) });
      page.drawText(`${value}.5`, { x: x + 8, y: 484 + value, size: 8, font });
      page.drawText(`Q${i + 1}`, { x: x + 14, y: 466, size: 8, font });
    });
    page.drawText(after, { x: 64, y: 400, size: 10, font });

    const layout = await extractDocumentLayout((await doc.save()).slice().buffer as ArrayBuffer);
    const { text } = formatExtractedLayout(layout, { outputFormat: fmt });
    expect(text).toBe(`${before}\n\n${after}`);
  });
});
