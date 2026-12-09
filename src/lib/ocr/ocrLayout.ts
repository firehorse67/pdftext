/** Turns Tesseract's words into a page layout the PDF to Text engine can format. */
import type { Block, Line } from 'tesseract.js';
import type { ExtractedPageLayout, PositionedTextItem } from '../pdfToTextEngine';

/** Words scoring below this are worth checking against the page. */
const DOUBTFUL_BELOW = 60;

export interface OcrPageLayout {
  layout: ExtractedPageLayout;
  doubtfulWords: string[];
}

interface OcrLine {
  words: Array<{ text: string; confidence: number; x: number; right: number }>;
  text: string;
  x: number;
  right: number;
  baselineY: number;
  size: number;
}

const hasReadableText = (text: string) => /[\p{L}\p{N}]{2}|\p{Lo}/u.test(text);

const isVertical = ({ baseline: b }: Line) => Math.abs(b.y1 - b.y0) > Math.abs(b.x1 - b.x0);

/** Specks, bindings and page edges come out as lone symbols or vertical text with a low score. */
const isNoise = (line: Line) =>
  line.words.length === 0 ||
  (line.confidence < 50 && !hasReadableText(line.text)) ||
  (line.confidence < 75 && isVertical(line));

function median(values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}

/**
 * Whether `line` ends a paragraph: it stops so far short of the lines around it that the next
 * line's first word would have fitted. Catches headings and list entries with no gap below.
 */
function endsShort(lines: OcrLine[], index: number): boolean {
  const line = lines[index];
  const next = lines[index + 1];
  const gap = next ? next.baselineY - line.baselineY : 0;
  if (!next || gap <= 0 || gap > line.size * 4) return false;
  if (Math.abs(next.x - line.x) > line.size * 4) return false;
  if (/^\p{Ll}/u.test(next.text) && !/[.!?:;]["”')]?$/.test(line.text)) return false;

  const neighbours = lines
    .slice(Math.max(0, index - 4), index + 6)
    .filter((other) => Math.abs(other.x - line.x) <= line.size * 4);
  const columnRight = Math.max(...neighbours.map((other) => other.right));
  const firstWord = next.words[0];
  const needed = firstWord.right - firstWord.x + line.size * 0.3;
  return columnRight - line.right > needed + (columnRight - line.x) * 0.01;
}

const isCapitalHeading = (text: string) =>
  text.split(/\s+/).length <= 8 &&
  (text.match(/\p{Lu}/gu)?.length ?? 0) >= 4 &&
  !/\p{Ll}/u.test(text) &&
  !/[.,;:]$/.test(text);

/** Tesseract measures in pixels; `pointsPerPixel` converts to the engine's points. */
export function layOutOcrPage(
  blocks: Block[],
  page: { pageNumber: number; width: number; height: number },
  pointsPerPixel: number,
): OcrPageLayout {
  const found = blocks
    .flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines))
    .filter((line) => !isNoise(line));
  const lines: OcrLine[] = found
    .filter((line) => !isVertical(line))
    .map((line) => ({
      text: line.text.trim(),
      words: line.words.map((word) => ({
        text: word.text,
        confidence: word.confidence,
        x: word.bbox.x0 * pointsPerPixel,
        right: word.bbox.x1 * pointsPerPixel,
      })),
      x: line.bbox.x0 * pointsPerPixel,
      right: line.bbox.x1 * pointsPerPixel,
      // One baseline per line, so words on a slightly curved page stay together.
      baselineY: ((line.baseline.y0 + line.baseline.y1) / 2) * pointsPerPixel,
      size: Math.max(4, line.rowAttributes.rowHeight * pointsPerPixel * 0.9),
    }));

  // Text printed up the side of the page goes after everything else.
  const lastBaseline = Math.max(0, ...lines.map((line) => line.baselineY));
  found.filter(isVertical).forEach((line, i) => {
    const size = Math.max(4, line.rowAttributes.rowHeight * pointsPerPixel * 0.9);
    const text = line.words.map((word) => word.text).join(' ');
    const right = text.length * size * 0.5;
    const baselineY = lastBaseline + (i + 1) * size * 4;
    const words = [{ text, confidence: line.confidence, x: 0, right }];
    lines.push({ text, words, x: 0, right, baselineY, size });
  });

  // Measured sizes wobble from line to line; treat near-normal lines as body text.
  const bodySize = median(lines.map((line) => line.size));
  for (const line of lines) {
    if (line.size > bodySize * 0.75 && line.size < bodySize * 1.3) line.size = bodySize;
  }

  const items: PositionedTextItem[] = [];
  let startsParagraph = false;
  lines.forEach((line, i) => {
    const endsParagraph = endsShort(lines, i);
    const isHeading = isCapitalHeading(line.text) && (endsParagraph || i === lines.length - 1);
    line.words.forEach((word, w) => {
      items.push({
        str: word.text,
        x: word.x,
        width: word.right - word.x,
        yFromTop: line.baselineY - line.size,
        baselineY: line.baselineY,
        height: line.size,
        fontSize: line.size,
        fontName: 'ocr',
        isBold: isHeading,
        isRotated: false,
        ...(startsParagraph && w === 0 ? { startsParagraph: true } : {}),
      });
    });
    startsParagraph = endsParagraph;
  });

  const doubtfulWords = lines
    .flatMap((line) => line.words)
    .filter((word) => word.confidence < DOUBTFUL_BELOW)
    .map((word) => word.text);
  return { layout: { ...page, items, graphicBoxes: [] }, doubtfulWords };
}
