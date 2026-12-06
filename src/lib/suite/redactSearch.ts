/**
 * Finds where redaction terms appear on each page: in the page text (including phrases that
 * wrap across lines or are split into several text runs) and in form fields and text boxes.
 *
 * Positions are in "display points": the page as pdf.js shows it at scale 1, after rotation and
 * cropping, with the origin at the top left and y pointing down.
 */
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import { openPdfDocument, pdfjsLib } from '../pdfWorker';

export type Point = [number, number];

/** A convex area to black out. A polygon, so angled text doesn't need an oversized box. */
export interface RedactionArea {
  pageNumber: number; // 1-based
  points: Point[];
}

export interface RedactionPage {
  pageNumber: number;
  width: number;
  height: number;
  /** pdf.js viewport transform at scale 1: PDF user space to display points. */
  transform: number[];
}

export interface RedactionSearchResult {
  pages: RedactionPage[];
  areas: RedactionArea[];
  /** Terms that were not found anywhere in the document. */
  unmatchedTerms: string[];
}

interface TextRun {
  text: string;
  points: Point[];
  /** Position along and across the reading direction, for ordering runs visually. */
  angle: number;
  along: number;
  across: number;
  length: number;
  size: number;
  endsLine: boolean;
}

const ANNOTATION_HIDDEN_FLAGS = 2 | 32; // Hidden, NoView

function normalizeForSearch(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[​-‍⁠﻿]/g, '')
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[­‐-―−]/g, '-')
    .toLowerCase();
}

/**
 * Builds a pattern for a term. Spaces match any (or missing) whitespace, including line breaks.
 * Words may also be hyphenated across a line break, and numbers, emails and similar may break
 * across lines without a hyphen.
 */
function termPattern(term: string): RegExp | null {
  const chars = Array.from(normalizeForSearch(term).trim().replace(/\s+/g, ' '));
  if (chars.length === 0) return null;
  let source = '';
  chars.forEach((char, i) => {
    if (char === ' ') {
      source += '\\s*';
      return;
    }
    source += char.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    const next = chars[i + 1];
    if (next && next !== ' ') {
      source += /\p{L}/u.test(char) ? '(?:-\\s*\\n\\s*)?' : '(?:-?\\s*\\n\\s*)?';
    }
  });
  return new RegExp(source, 'gu');
}

function isTextItem(item: unknown): item is TextItem {
  return typeof item === 'object' && item !== null && 'str' in item && 'transform' in item;
}

function toTextRun(item: TextItem, viewportTransform: number[], vertical: boolean): TextRun {
  const t: number[] = pdfjsLib.Util.transform(viewportTransform, item.transform);
  const unit = Math.hypot(viewportTransform[0], viewportTransform[1]) || 1;
  const lengthX = Math.hypot(t[0], t[1]);
  const lengthY = Math.hypot(t[2], t[3]);
  // Unit vectors along the baseline and towards the top of the glyphs, in display space.
  const right: Point = lengthX > 0 ? [t[0] / lengthX, t[1] / lengthX] : [1, 0];
  const up: Point = lengthY > 0 ? [t[2] / lengthY, t[3] / lengthY] : [0, -1];
  const size = Math.max(lengthY, vertical ? 0 : item.height * unit, 1);
  const at = (x: number, y: number): Point => [
    t[4] + right[0] * x + up[0] * y,
    t[5] + right[1] * x + up[1] * y,
  ];

  let left: number;
  let rightEdge: number;
  let bottom: number;
  let top: number;
  if (vertical) {
    // Vertical writing runs down from the origin, which is at the top centre of the first glyph.
    left = -size;
    rightEdge = size;
    bottom = -item.height * unit - size * 0.25;
    top = size * 0.25;
  } else {
    const width = (item.width || item.str.length * size * 0.5) * unit;
    left = Math.min(0, width) - 2;
    rightEdge = Math.max(0, width) + 4;
    bottom = -size * 0.3;
    top = Math.max(size * 1.1, 8);
  }

  return {
    text: normalizeForSearch(item.str),
    points: [at(left, bottom), at(rightEdge, bottom), at(rightEdge, top), at(left, top)],
    angle: vertical ? 1000 : Math.round((Math.atan2(right[1], right[0]) * 180) / Math.PI),
    along: t[4] * right[0] + t[5] * right[1],
    across: t[5] * right[0] - t[4] * right[1],
    length: vertical ? 0 : item.width * unit,
    size,
    endsLine: item.hasEOL,
  };
}

/** Runs in reading position: lines top to bottom, left to right, whatever order they were drawn. */
function inVisualOrder(runs: TextRun[]): TextRun[] {
  const sorted = runs
    .filter((run) => run.text.trim() && run.angle !== 1000)
    .sort((a, b) => a.angle - b.angle || a.across - b.across);
  const lines: TextRun[][] = [];
  for (const run of sorted) {
    const line = lines[lines.length - 1];
    const first = line?.[0];
    if (first && first.angle === run.angle && run.across - first.across < first.size * 0.4) {
      line.push(run);
    } else {
      lines.push([run]);
    }
  }
  return lines.flatMap((line) => {
    line.sort((a, b) => a.along - b.along);
    return line.map((run, i) => {
      const next = line[i + 1];
      const gap = next ? next.along - (run.along + run.length) : 0;
      return {
        ...run,
        text: next && gap > run.size * 0.15 ? `${run.text} ` : run.text,
        endsLine: !next,
      };
    });
  });
}

/** Adds the runs touched by any match to `hits` (by their shared `points` array). */
function matchRuns(runs: TextRun[], patterns: RegExp[], found: Set<number>, hits: Set<Point[]>) {
  let text = '';
  const spans = runs.map((run) => {
    const start = text.length;
    text += run.text;
    const end = text.length;
    if (run.endsLine) text += '\n';
    return { start, end, run };
  });
  patterns.forEach((pattern, index) => {
    let first = 0;
    for (const match of text.matchAll(pattern)) {
      found.add(index);
      const matchEnd = match.index + match[0].length;
      while (first < spans.length && spans[first].end <= match.index) first += 1;
      for (let i = first; i < spans.length && spans[i].start < matchEnd; i++) {
        if (spans[i].run.text.trim()) hits.add(spans[i].run.points);
      }
    }
  });
}

interface AnnotationData {
  subtype?: string;
  annotationFlags?: number;
  rect?: number[];
  fieldValue?: unknown;
  options?: Array<{ exportValue?: string; displayValue?: string }>;
  contentsObj?: { str?: string };
  textContent?: string[];
}

/** Text an annotation shows on the page: form field values, text boxes and stamps. */
function visibleAnnotationText(annotation: AnnotationData): string {
  const parts: string[] = [];
  if (annotation.subtype === 'Widget') {
    const values = [annotation.fieldValue].flat().filter((v) => typeof v === 'string') as string[];
    parts.push(...values);
    for (const option of annotation.options ?? []) {
      if (option.displayValue && values.includes(option.exportValue ?? '')) {
        parts.push(option.displayValue);
      }
    }
  } else if (annotation.subtype === 'FreeText') {
    parts.push(annotation.contentsObj?.str ?? '');
  }
  if (annotation.textContent) parts.push(annotation.textContent.join('\n'));
  return normalizeForSearch(parts.join('\n\n').replace(/\r\n?/g, '\n'));
}

/** Display-space corners of a PDF user-space rectangle. */
export function rectToDisplay(rect: number[], transform: number[]): Point[] {
  const [a, b, c, d, e, f] = transform;
  const [x1, y1, x2, y2] = rect;
  return (
    [
      [x1, y1],
      [x2, y1],
      [x2, y2],
      [x1, y2],
    ] as Point[]
  ).map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
}

export async function findRedactionAreas(
  buffer: ArrayBuffer,
  searchTerms: string[],
): Promise<RedactionSearchResult> {
  const terms: string[] = [];
  const patterns: RegExp[] = [];
  for (const term of searchTerms) {
    const pattern = termPattern(term);
    if (!pattern) continue;
    terms.push(term.trim());
    patterns.push(pattern);
  }

  const found = new Set<number>();
  const pages: RedactionPage[] = [];
  const areas: RedactionArea[] = [];
  const loadingTask = openPdfDocument(new Uint8Array(buffer.slice(0)));
  try {
    const pdf = await loadingTask.promise;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const { width, height, transform } = page.getViewport({ scale: 1 });
      pages.push({ pageNumber, width, height, transform });
      if (patterns.length === 0) continue;

      const content = await page.getTextContent();
      const runs = content.items
        .filter(isTextItem)
        .map((item) =>
          toTextRun(item, transform, Boolean(content.styles[item.fontName]?.vertical)),
        );
      const hits = new Set<Point[]>();
      // Drawing order follows columns; visual order catches text drawn out of sequence.
      matchRuns(runs, patterns, found, hits);
      matchRuns(inVisualOrder(runs), patterns, found, hits);
      for (const points of hits) areas.push({ pageNumber, points });

      for (const annotation of (await page.getAnnotations()) as AnnotationData[]) {
        if (!annotation.rect || (annotation.annotationFlags ?? 0) & ANNOTATION_HIDDEN_FLAGS) {
          continue;
        }
        const text = visibleAnnotationText(annotation);
        if (!text) continue;
        let matched = false;
        patterns.forEach((pattern, index) => {
          if (text.search(pattern) < 0) return;
          found.add(index);
          matched = true;
        });
        if (matched) areas.push({ pageNumber, points: rectToDisplay(annotation.rect, transform) });
      }
    }
  } finally {
    await loadingTask.destroy();
  }

  return { pages, areas, unmatchedTerms: terms.filter((_, index) => !found.has(index)) };
}

/** Whether two convex polygons overlap (separating axis test). */
export function polygonsOverlap(a: Point[], b: Point[]): boolean {
  for (const polygon of [a, b]) {
    for (let i = 0; i < polygon.length; i++) {
      const [x1, y1] = polygon[i];
      const [x2, y2] = polygon[(i + 1) % polygon.length];
      const project = (points: Point[]) => points.map(([x, y]) => x * (y1 - y2) + y * (x2 - x1));
      const pa = project(a);
      const pb = project(b);
      if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
    }
  }
  return true;
}
