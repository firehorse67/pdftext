import type { Block, Line } from 'tesseract.js';
import { describe, expect, it } from 'vitest';
import { layOutOcrPage } from '../ocr/ocrLayout';
import { isWellRead } from '../ocr/recognizePage';
import { measureTilt } from '../ocr/skew';
import { formatExtractedLayout } from '../pdfToTextEngine';

// Invented text only.
const CHAR = 10;
const PAGE = { pageNumber: 1, width: 1000, height: 1400 };

function makeLine(
  text: string,
  x: number,
  y: number,
  options: { confidence?: number; vertical?: boolean } = {},
): Line {
  const { confidence = 95, vertical = false } = options;
  let at = x;
  const words = text.split(' ').map((word) => {
    const bbox = { x0: at, y0: y - 18, x1: at + word.length * CHAR, y1: y };
    at = bbox.x1 + CHAR;
    return { text: word, confidence, bbox };
  });
  const right = at - CHAR;
  const bbox = vertical
    ? { x0: x, y0: y, x1: x + 20, y1: y + 900 }
    : { x0: x, y0: y - 18, x1: right, y1: y };
  const baseline = vertical
    ? { x0: x, y0: y, x1: x, y1: y + 900 }
    : { x0: x, y0: y, x1: right, y1: y };
  return {
    text: `${text}\n`,
    confidence,
    words,
    bbox,
    baseline,
    rowAttributes: { rowHeight: 24, ascenders: 6, descenders: 6 },
  } as unknown as Line;
}

const blockOf = (...lines: Line[]) => ({ paragraphs: [{ lines }] }) as unknown as Block;

function textOf(blocks: Block[], outputFormat: 'txt' | 'md' = 'txt') {
  return formatExtractedLayout(
    { totalPages: 1, pages: [layOutOcrPage(blocks, PAGE, 1).layout] },
    { outputFormat, skipChartsAndFigures: false, stripHeadersAndFooters: false },
  ).text;
}

describe('OCR layout', () => {
  it('rejoins lines, and splits off headings and entries that have no gap around them', () => {
    const lines = [
      'GARDEN NOTES',
      'SOIL - Add compost in early spring and water it in well after plant-',
      'ing the first seedlings.',
      'SHADE - Keep young ferns out of the afternoon sun until they are tall',
      'enough to shelter one another.',
    ].map((text, i) => makeLine(text, 60, 200 + i * 28));
    expect(textOf([blockOf(...lines)], 'md')).toBe(
      [
        '## GARDEN NOTES',
        'SOIL - Add compost in early spring and water it in well after planting the first seedlings.',
        'SHADE - Keep young ferns out of the afternoon sun until they are tall enough to shelter one another.',
      ].join('\n\n'),
    );
  });

  it('puts table cells read as separate columns back into rows', () => {
    const column = (x: number, cells: string[]) =>
      blockOf(...cells.map((cell, i) => makeLine(cell, x, 200 + i * 40)));
    expect(
      textOf(
        [
          column(60, ['Component', 'Interest', 'Rent']),
          column(450, ['Cash', '12.25', '40.00']),
          column(700, ['Taxable', '13.25', '41.00']),
        ],
        'md',
      ),
    ).toBe(
      '| Component | Cash | Taxable |\n| --- | --- | --- |\n| Interest | 12.25 | 13.25 |\n| Rent | 40.00 | 41.00 |',
    );
  });

  it('drops specks and bindings, but keeps clear text printed up the side', () => {
    const body = makeLine('A clear sentence in the middle.', 100, 300);
    const text = textOf([
      blockOf(makeLine(')', 5, 300, { confidence: 30 })),
      blockOf(makeLine('S3322 AA', 5, 100, { confidence: 45, vertical: true })),
      blockOf(body),
      blockOf(makeLine('Form 12B', 950, 100, { vertical: true })),
    ]);
    expect(text).toBe('A clear sentence in the middle.\n\nForm 12B');
  });

  it('lists words it is unsure of', () => {
    const blocks = [
      blockOf(makeLine('Clear words', 60, 200), makeLine('smudge', 60, 300, { confidence: 40 })),
    ];
    expect(layOutOcrPage(blocks, PAGE, 1).doubtfulWords).toEqual(['smudge']);
  });
});

it('does not count text read sideways or with low confidence as well read', () => {
  const page = (line: Line) => ({ blocks: [blockOf(line)], text: line.text });
  expect(isWellRead(page(makeLine('Plain upright text', 60, 200)))).toBe(true);
  expect(isWellRead(page(makeLine('Plain upright text', 60, 200, { vertical: true })))).toBe(false);
  expect(isWellRead(page(makeLine('Plain upright text', 60, 200, { confidence: 35 })))).toBe(false);
});

describe('measuring tilt', () => {
  /** A grey page with rows of dashes standing in for words, and a dark strip down one side. */
  function drawPage(degrees: number) {
    const [width, height] = [700, 900];
    const slope = Math.tan((degrees * Math.PI) / 180);
    const grey = new Uint8ClampedArray(width * height).fill(225);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const row = y - (x - width / 2) * slope;
        const isText = x > 80 && x < 600 && row > 120 && row < 780 && row % 22 < 7 && x % 30 < 24;
        if (isText || x > 670) grey[y * width + x] = 60;
      }
    }
    return measureTilt(grey, width, height);
  }

  it.each([-7, -2, 1, 5])('finds a tilt of %s degrees', (degrees) => {
    expect(Math.abs(drawPage(degrees) - degrees)).toBeLessThanOrEqual(0.25);
  });

  it('leaves straight and blank pages alone', () => {
    expect(drawPage(0)).toBe(0);
    expect(measureTilt(new Uint8ClampedArray(700 * 900).fill(255), 700, 900)).toBe(0);
  });
});
