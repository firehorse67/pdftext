import { isMoney, layOutTable, scanFigures, type FigureTable } from './figureTables';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import { openPdfDocument, pdfjsLib } from './pdfWorker';

export type OutputTextFormat = 'txt' | 'md';
export type ChunkSplitMode = 'headings' | 'tokens';

export interface PdfToTextOptions {
  reconstructParagraphs: boolean;
  preserveBulletLists: boolean;
  preserveHeadings: boolean;
  skipChartsAndFigures: boolean;
  stripHeadersAndFooters: boolean;
  stripRepeatedBanners: boolean;
  customStripPhrases: string;
  dehyphenate: boolean;
  includePageMarkers: boolean;
  pageRange: string;
  ocrFallback: boolean;
  outputFormat: OutputTextFormat;
}

export const DEFAULT_PDF_TO_TEXT_OPTIONS: PdfToTextOptions = {
  reconstructParagraphs: true,
  preserveBulletLists: true,
  preserveHeadings: true,
  skipChartsAndFigures: true,
  stripHeadersAndFooters: true,
  stripRepeatedBanners: true,
  customStripPhrases: '',
  dehyphenate: true,
  includePageMarkers: false,
  pageRange: '',
  ocrFallback: false,
  outputFormat: 'txt',
};

export interface TextChunkOptions {
  mode: ChunkSplitMode;
  maxTokensPerChunk: number;
  baseFileName?: string;
  outputFormat: OutputTextFormat;
}

export interface TextChunkItem {
  index: number;
  title: string;
  fileName: string;
  content: string;
  wordCount: number;
  estimatedTokens: number;
}

export interface PositionedTextItem {
  str: string;
  x: number;
  yFromTop: number;
  baselineY: number;
  width: number;
  height: number;
  fontSize: number;
  fontName: string;
  isBold: boolean;
  isRotated: boolean;
  /** Known to begin a paragraph, whatever the spacing (set by OCR). */
  startsParagraph?: boolean;
}

export interface GraphicBox {
  kind: 'image' | 'vector';
  x: number;
  yFromTop: number;
  width: number;
  height: number;
}

export interface ExtractedPageLayout {
  pageNumber: number;
  width: number;
  height: number;
  items: PositionedTextItem[];
  graphicBoxes: GraphicBox[];
}

export interface ExtractedDocumentLayout {
  totalPages: number;
  pages: ExtractedPageLayout[];
}

export interface TextExtractionStats {
  pagesProcessed: number;
  totalPages: number;
  paragraphCount: number;
  wordCount: number;
  charCount: number;
  estimatedTokens: number;
  strippedItemsCount: number;
}

export interface FormattedTextResult {
  text: string;
  stats: TextExtractionStats;
}

interface VisualLine {
  text: string;
  x: number;
  right: number;
  yFromTop: number;
  baselineY: number;
  height: number;
  fontSize: number;
  isBold: boolean;
  items: PositionedTextItem[];
  forceNewBlock?: boolean;
  colLeft?: number;
  colRight?: number;
  tableLeftCells?: string[];
  tableRightText?: string;
  isTableContinuation?: boolean;
  /** Table of figures this line belongs to; the filters below leave such lines alone. */
  figureTable?: FigureTable<VisualLine>;
  /** Shares its row with an amount of money. */
  moneyRow?: { labelled: boolean };
  /** A finished row of a table of figures, to be output on its own. */
  isFigureRow?: boolean;
  /** First row of a table with column names. */
  startsTable?: boolean;
}

interface ChartRegion {
  x: number;
  y: number;
  right: number;
  bottom: number;
  kind: 'image' | 'vector';
}

interface TextBlock {
  type: 'heading' | 'paragraph' | 'list-item' | 'table-row';
  text: string;
  startX: number;
  tableCells?: string[];
  /** A table row that no other text may be joined to. */
  isClosed?: boolean;
  startsTable?: boolean;
}

const BULLET_LINE_RE =
  /^(?:[•●○▪▫◦‣⁃*]|[-–—](?=\s)|\d{1,3}[.)]|\([a-zA-Z0-9]{1,3}\)|[a-zA-Z][.)])\s+\S/;
const BOLD_FONT_RE = /bold|black|heavy|demi/i;
const PAGE_NUMBER_RE =
  /^(?:page\s*)?\d+(?:\s*(?:of|\/)\s*\d+)?$|^[-–—]\s*\d+\s*[-–—]$|^[ivxlcdm]{1,6}$/i;
const AXIS_TOKEN_RE =
  /^(?:[+-]?\$?\d+(?:[.,]\d+)*(?:%|k|m|b)?|Q[1-4]|FY\d{2,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*)$/i;
const ISOLATED_NUMBER_RE = /^[+-]?[$€£]?\d+(?:[.,]\d+)*(?:%|k|m|b)?$/i;

function normalizePdfString(raw: string): string {
  return raw
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    .replace(/[\uF0B7\uF0A7\uF076\u25CF\u25AA\u25E6\u2023\u2043]/g, '•')
    .replace(/\u00A0/g, ' ');
}

function isTextItem(item: unknown): item is TextItem {
  return typeof item === 'object' && item !== null && 'str' in item && 'transform' in item;
}

function transformRectToViewport(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  matrix: number[],
): { x: number; yFromTop: number; width: number; height: number } {
  const corners: [number, number][] = [
    [minX, minY],
    [maxX, minY],
    [minX, maxY],
    [maxX, maxY],
  ];
  let vxMin = Infinity;
  let vyMin = Infinity;
  let vxMax = -Infinity;
  let vyMax = -Infinity;

  for (const [cx, cy] of corners) {
    const pt = [cx, cy];
    pdfjsLib.Util.applyTransform(pt, matrix);
    if (pt[0] < vxMin) vxMin = pt[0];
    if (pt[1] < vyMin) vyMin = pt[1];
    if (pt[0] > vxMax) vxMax = pt[0];
    if (pt[1] > vyMax) vyMax = pt[1];
  }

  return {
    x: vxMin,
    yFromTop: vyMin,
    width: Math.max(0, vxMax - vxMin),
    height: Math.max(0, vyMax - vyMin),
  };
}

function extractGraphicBoxesFromOps(
  fnArray: number[],
  argsArray: unknown[],
  viewportTransform: number[],
  pageWidth: number,
  pageHeight: number,
): GraphicBox[] {
  const { OPS, Util } = pdfjsLib;
  const boxes: GraphicBox[] = [];
  let ctm: number[] = [1, 0, 0, 1, 0, 0];
  const ctmStack: number[][] = [];

  const isPlausibleGraphic = (box: { width: number; height: number }) => {
    const isFullPage = box.width > pageWidth * 0.9 && box.height > pageHeight * 0.9;
    const isTooTiny = box.width < 4 || box.height < 4;
    return !isFullPage && !isTooTiny;
  };

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[];

    if (fn === OPS.save || fn === OPS.beginGroup) {
      ctmStack.push([...ctm]);
    } else if (fn === OPS.restore || fn === OPS.endGroup || fn === OPS.paintFormXObjectEnd) {
      if (ctmStack.length > 0) {
        ctm = ctmStack.pop()!;
      }
    } else if (fn === OPS.paintFormXObjectBegin) {
      ctmStack.push([...ctm]);
      const matrix = args?.[0];
      if (Array.isArray(matrix) && matrix.length >= 6) {
        ctm = Util.transform(ctm, matrix);
      }
    } else if (fn === OPS.transform) {
      if (Array.isArray(args) && args.length >= 6) {
        ctm = Util.transform(ctm, args as number[]);
      }
    } else if (
      fn === OPS.paintImageXObject ||
      fn === OPS.paintInlineImageXObject ||
      fn === OPS.paintImageMaskXObject
    ) {
      const m = Util.transform(viewportTransform, ctm);
      const rect = transformRectToViewport(0, 0, 1, 1, m);
      if (rect.width >= 20 && rect.height >= 16 && isPlausibleGraphic(rect)) {
        boxes.push({ kind: 'image', ...rect });
      }
    } else if (fn === OPS.constructPath) {
      const op = args?.[0] as number | undefined;
      const minMax = args?.[2] as ArrayLike<number> | undefined;
      if (
        op !== OPS.clip &&
        op !== OPS.eoClip &&
        op !== OPS.endPath &&
        minMax &&
        minMax.length >= 4
      ) {
        const m = Util.transform(viewportTransform, ctm);
        const rect = transformRectToViewport(minMax[0], minMax[1], minMax[2], minMax[3], m);
        // Ignore hairlines / single horizontal underlines (height < 5)
        if (isPlausibleGraphic(rect) && (rect.height >= 5 || rect.width >= 15)) {
          boxes.push({ kind: 'vector', ...rect });
        }
      }
    }
  }

  return boxes;
}

/**
 * Stage A: Extracts raw positioned text items and graphic bounding boxes from every page
 * of a PDF buffer using PDF.js. This allows re-formatting options to re-run instantaneously.
 */
export async function extractDocumentLayout(
  fileBuffer: ArrayBuffer,
  onProgress?: (page: number, total: number) => void,
): Promise<ExtractedDocumentLayout> {
  const dataCopy = new Uint8Array(fileBuffer.slice(0));
  const loadingTask = openPdfDocument(dataCopy, undefined, { fontExtraProperties: true });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const pages: ExtractedPageLayout[] = [];

  try {
    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
      onProgress?.(pageNumber, totalPages);
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();

      let graphicBoxes: GraphicBox[] = [];
      try {
        const opList = await page.getOperatorList();
        graphicBoxes = extractGraphicBoxesFromOps(
          opList.fnArray,
          opList.argsArray,
          viewport.transform,
          viewport.width,
          viewport.height,
        );
      } catch {
        // Non-fatal: continue with text-only heuristics if operator list inspection fails
        graphicBoxes = [];
      }

      // pdf.js gives fonts internal names; the real one is known once the page's fonts are loaded.
      const realFontName = (fontName: string): string => {
        if (!page.commonObjs.has(fontName)) return '';
        const font = page.commonObjs.get(fontName) as { name?: string } | null;
        return font?.name ?? '';
      };

      const styles = (textContent.styles ?? {}) as Record<string, { fontFamily?: string }>;
      const items: PositionedTextItem[] = [];

      for (const rawItem of textContent.items) {
        if (!isTextItem(rawItem)) continue;
        const normalized = normalizePdfString(rawItem.str);
        if (!normalized.trim()) continue;

        const vt = pdfjsLib.Util.transform(viewport.transform, rawItem.transform);
        const scaleX = Math.hypot(vt[0], vt[1]);
        const scaleY = Math.hypot(vt[2], vt[3]);
        const fontSize = Math.hypot(rawItem.transform[0], rawItem.transform[1]) || scaleY || 11;
        const height = rawItem.height > 0 ? rawItem.height : scaleY || fontSize;
        const width = rawItem.width > 0 ? rawItem.width : normalized.length * fontSize * 0.5;
        const baselineY = vt[5];
        const yFromTop = baselineY - height;
        const x = vt[4];

        // Baseline skew > ~8.5 deg or inverted horizontal text indicates vertical/angled labels,
        // while keeping horizontal italic text (where vt[1] ~ 0 and only vt[2] slants).
        const isRotated = scaleX > 0 && (Math.abs(vt[1]) / scaleX > 0.15 || vt[0] < -0.1 * scaleX);

        const styleFamily = styles[rawItem.fontName]?.fontFamily ?? '';
        const isBold = BOLD_FONT_RE.test(
          `${rawItem.fontName} ${styleFamily} ${realFontName(rawItem.fontName)}`,
        );

        items.push({
          str: normalized,
          x,
          yFromTop,
          baselineY,
          width,
          height,
          fontSize,
          fontName: rawItem.fontName,
          isBold,
          isRotated,
        });
      }

      pages.push({
        pageNumber,
        width: viewport.width,
        height: viewport.height,
        items,
        graphicBoxes,
      });
    }
  } finally {
    await loadingTask.destroy();
  }

  return { totalPages, pages };
}

/** Page numbers in a range such as "1-5, 8": every page if blank, none if nothing matches. */
export function parsePageRange(rangeInput: string, totalPages: number): Set<number> {
  const trimmed = rangeInput.trim();
  if (!trimmed) {
    return new Set(Array.from({ length: totalPages }, (_, idx) => idx + 1));
  }

  const selected = new Set<number>();
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const [a, b] = [Number(rangeMatch[1]), Number(rangeMatch[2])];
      const start = Math.max(1, Math.min(a, b));
      const end = Math.min(totalPages, Math.max(a, b));
      for (let p = start; p <= end; p++) {
        selected.add(p);
      }
    } else if (/^\d+$/.test(token)) {
      const pageNum = Number(token);
      if (pageNum >= 1 && pageNum <= totalPages) {
        selected.add(pageNum);
      }
    }
  }

  return selected;
}

function buildVisualLine(items: PositionedTextItem[]): VisualLine {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let text = '';
  let maxFontSize = 0;
  let maxHeight = 0;
  let boldChars = 0;
  let totalChars = 0;
  let baselineSum = 0;
  let minY = Infinity;
  let maxRight = -Infinity;

  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i];
    const clean = item.str.trim();
    if (!clean) continue;

    if (text.length > 0) {
      const prev = sorted[i - 1];
      const prevRight = prev.x + prev.width;
      const gap = item.x - prevRight;
      const avgCharWidth =
        prev.str.length > 0
          ? Math.max(prev.width / prev.str.length, item.fontSize * 0.25)
          : item.fontSize * 0.4;
      const prevEndsWithSpaceOrHyphen = /[\s-]$/.test(text);
      const currStartsWithPunct = /^[,.;:!?)]/.test(clean);

      if (!prevEndsWithSpaceOrHyphen && !currStartsWithPunct && gap > avgCharWidth * 0.22) {
        text += ' ';
      } else if (gap > item.fontSize * 0.18 && !text.endsWith(' ') && !currStartsWithPunct) {
        text += ' ';
      }
    }

    text += clean;
    if (item.fontSize > maxFontSize) maxFontSize = item.fontSize;
    if (item.height > maxHeight) maxHeight = item.height;
    if (item.isBold) boldChars += clean.length;
    totalChars += clean.length;
    baselineSum += item.baselineY;
    if (item.yFromTop < minY) minY = item.yFromTop;
    if (item.x + item.width > maxRight) maxRight = item.x + item.width;
  }

  return {
    text: text.trim(),
    x: sorted[0].x,
    right: maxRight,
    yFromTop: minY,
    baselineY: baselineSum / sorted.length,
    height: maxHeight,
    fontSize: maxFontSize,
    isBold: totalChars > 0 && boldChars / totalChars >= 0.6,
    items: sorted,
    ...(sorted[0].startsParagraph ? { forceNewBlock: true } : {}),
  };
}

function detectRecurringColumnStartXs(baselineGroups: PositionedTextItem[][]): number[] {
  const buckets: Array<{ center: number; groupIndices: Set<number>; sum: number; count: number }> =
    [];

  const addCandidate = (x: number, groupIdx: number) => {
    let bestBucket: (typeof buckets)[number] | null = null;
    let bestDist = Infinity;
    for (const bucket of buckets) {
      const dist = Math.abs(bucket.center - x);
      if (dist <= 3.5 && dist < bestDist) {
        bestDist = dist;
        bestBucket = bucket;
      }
    }
    if (bestBucket) {
      bestBucket.groupIndices.add(groupIdx);
      bestBucket.sum += x;
      bestBucket.count += 1;
      bestBucket.center = bestBucket.sum / bestBucket.count;
    } else {
      buckets.push({
        center: x,
        groupIndices: new Set([groupIdx]),
        sum: x,
        count: 1,
      });
    }
  };

  for (let gIdx = 0; gIdx < baselineGroups.length; gIdx++) {
    const byX = [...baselineGroups[gIdx]].sort((a, b) => a.x - b.x);
    if (byX.length === 0) continue;
    addCandidate(byX[0].x, gIdx);
    for (let i = 1; i < byX.length; i++) {
      const prev = byX[i - 1];
      const curr = byX[i];
      const gap = curr.x - (prev.x + prev.width);
      const fontSize = Math.max(prev.fontSize, curr.fontSize, 10);
      if (gap >= Math.max(fontSize * 0.72, 7)) {
        addCandidate(curr.x, gIdx);
      }
    }
  }

  return buckets.filter((b) => b.groupIndices.size >= 3).map((b) => b.center);
}

function clusterPageLines(
  items: PositionedTextItem[],
  skipRotated: boolean,
): { lines: VisualLine[]; rotatedSkipped: number } {
  let rotatedSkipped = 0;
  const activeItems = items.filter((item) => {
    if (skipRotated && item.isRotated) {
      rotatedSkipped++;
      return false;
    }
    return item.str.trim().length > 0;
  });

  if (activeItems.length === 0) {
    return { lines: [], rotatedSkipped };
  }

  const sortedByY = [...activeItems].sort((a, b) => a.baselineY - b.baselineY || a.x - b.x);
  const baselineGroups: PositionedTextItem[][] = [];

  for (const item of sortedByY) {
    const currentGroup = baselineGroups[baselineGroups.length - 1];
    if (!currentGroup) {
      baselineGroups.push([item]);
      continue;
    }

    const ref = currentGroup[0];
    const tolerance = Math.max(2, Math.min(ref.height, item.height) * 0.45);
    if (Math.abs(item.baselineY - ref.baselineY) <= tolerance) {
      currentGroup.push(item);
    } else {
      baselineGroups.push([item]);
    }
  }

  const colStartXs = detectRecurringColumnStartXs(baselineGroups);
  const lines: VisualLine[] = [];
  for (const group of baselineGroups) {
    const byX = [...group].sort((a, b) => a.x - b.x);
    let currentChunk: PositionedTextItem[] = [byX[0]];

    for (let i = 1; i < byX.length; i++) {
      const prev = byX[i - 1];
      const curr = byX[i];
      const gap = curr.x - (prev.x + prev.width);
      const fontSize = Math.max(prev.fontSize, curr.fontSize, 10);
      const alignsWithColStart = colStartXs.some((cx) => Math.abs(curr.x - cx) <= 3.5);
      // Split across wide gutters or aligned multi-column starts while keeping prose words together
      if (
        gap > Math.max(fontSize * 1.4, 13) ||
        (gap >= Math.max(fontSize * 0.72, 7) && alignsWithColStart)
      ) {
        lines.push(buildVisualLine(currentChunk));
        currentChunk = [curr];
      } else {
        currentChunk.push(curr);
      }
    }

    if (currentChunk.length > 0) {
      lines.push(buildVisualLine(currentChunk));
    }
  }

  return { lines, rotatedSkipped };
}

function normalizeMarginSignature(text: string): string {
  return text.trim().toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ');
}

/** Marks the lines that belong to tables of figures, or share a row with an amount of money. */
function markFigures(lines: VisualLine[], page: ExtractedPageLayout): VisualLine[] {
  const { tables, moneyLines } = scanFigures(
    lines,
    buildChartRegions(page.graphicBoxes, page.width),
    (items) => buildVisualLine(items).text,
  );
  for (const table of tables) {
    for (const line of table.lines) line.figureTable = table;
  }
  for (const [line, row] of moneyLines) line.moneyRow = row;
  return lines;
}

function stripHeadersAndFootersAcrossPages(
  pagesLines: Array<{ page: ExtractedPageLayout; lines: VisualLine[] }>,
): { filtered: Array<{ page: ExtractedPageLayout; lines: VisualLine[] }>; strippedCount: number } {
  const signatureCounts = new Map<string, Set<number>>();
  const isMarginLine = (line: VisualLine, pageHeight: number) =>
    line.yFromTop <= pageHeight * 0.085 || line.yFromTop >= pageHeight * 0.915;
  // Amounts, and tables that run into the margin, are content. A small block of details wholly
  // inside the margin may be a running header, but only if it repeats exactly, digits included.
  const isContent = (line: VisualLine, pageHeight: number) =>
    Boolean(line.moneyRow) ||
    [...(line.figureTable?.lines ?? [])].some((other) => !isMarginLine(other, pageHeight));
  const signatureOf = (line: VisualLine) =>
    line.figureTable ? `=${line.text.trim()}` : normalizeMarginSignature(line.text);

  if (pagesLines.length >= 2) {
    for (const { page, lines } of pagesLines) {
      for (const line of lines) {
        if (!isMarginLine(line, page.height)) continue;
        const sig = signatureOf(line);
        if (!sig) continue;
        if (!signatureCounts.has(sig)) {
          signatureCounts.set(sig, new Set());
        }
        signatureCounts.get(sig)!.add(page.pageNumber);
      }
    }
  }

  let strippedCount = 0;
  const filtered = pagesLines.map(({ page, lines }) => {
    const kept: VisualLine[] = [];
    for (const line of lines) {
      if (isMarginLine(line, page.height)) {
        const trimmed = line.text.trim();
        const repeatsAcrossPages = (signatureCounts.get(signatureOf(line))?.size ?? 0) >= 2;
        const isPageNumber = PAGE_NUMBER_RE.test(trimmed);
        if (
          isContent(line, page.height)
            ? isPageNumber && /^page/i.test(trimmed)
            : isPageNumber || repeatsAcrossPages
        ) {
          strippedCount++;
          continue;
        }
      }
      kept.push(line);
    }
    return { page, lines: kept };
  });

  return { filtered, strippedCount };
}

function collectRepeatedBannerSignatures(
  pagesLines: Array<{ pageNumber: number; lines: VisualLine[] }>,
): Map<string, string> {
  const repeated = new Map<string, string>();
  if (pagesLines.length < 3) return repeated;

  const pageSets = new Map<string, Set<number>>();
  const maxPerPage = new Map<string, number>();
  const sampleText = new Map<string, string>();

  for (const { pageNumber, lines } of pagesLines) {
    const countsThisPage = new Map<string, number>();
    for (const line of lines) {
      const trimmed = line.text.trim();
      if (
        line.figureTable ||
        line.moneyRow ||
        trimmed.length < 8 ||
        trimmed.length > 115 ||
        BULLET_LINE_RE.test(trimmed) ||
        trimmed.endsWith('.')
      ) {
        continue;
      }
      const sig = normalizeMarginSignature(trimmed);
      if (!sig) continue;
      countsThisPage.set(sig, (countsThisPage.get(sig) ?? 0) + 1);
      if (!sampleText.has(sig)) {
        sampleText.set(sig, trimmed);
      }
    }

    for (const [sig, count] of countsThisPage.entries()) {
      if (!pageSets.has(sig)) pageSets.set(sig, new Set());
      pageSets.get(sig)!.add(pageNumber);
      maxPerPage.set(sig, Math.max(maxPerPage.get(sig) ?? 0, count));
    }
  }

  for (const [sig, pages] of pageSets.entries()) {
    if (pages.size >= 3 && (maxPerPage.get(sig) ?? 0) === 1) {
      repeated.set(sig, sampleText.get(sig) ?? sig);
    }
  }

  return repeated;
}

/**
 * Inspects an extracted document and returns representative mid-page banner strings
 * that repeat once per page across 3 or more pages.
 */
export function detectRepeatedMidPageBanners(doc: ExtractedDocumentLayout): string[] {
  const pageLines = doc.pages.map((p) => ({
    pageNumber: p.pageNumber,
    lines: markFigures(clusterPageLines(p.items, true).lines, p),
  }));
  return Array.from(collectRepeatedBannerSignatures(pageLines).values()).slice(0, 8);
}

function stripMidPageBannersAndCustomPhrases(
  pagesLines: Array<{ page: ExtractedPageLayout; lines: VisualLine[] }>,
  options: PdfToTextOptions,
): { filtered: Array<{ page: ExtractedPageLayout; lines: VisualLine[] }>; strippedCount: number } {
  const customPhrases = options.customStripPhrases
    .split(/[\n,]+/)
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p.length >= 2);

  const repeatedBanners = options.stripRepeatedBanners
    ? collectRepeatedBannerSignatures(
        pagesLines.map(({ page, lines }) => ({ pageNumber: page.pageNumber, lines })),
      )
    : new Map<string, string>();

  if (customPhrases.length === 0 && repeatedBanners.size === 0) {
    return { filtered: pagesLines, strippedCount: 0 };
  }

  let strippedCount = 0;
  const filtered = pagesLines.map(({ page, lines }) => {
    const kept: VisualLine[] = [];
    for (const line of lines) {
      const trimmed = line.text.trim();
      const lower = trimmed.toLowerCase();
      const matchesCustom = customPhrases.some((phrase) => lower.includes(phrase));
      const matchesBanner =
        !line.figureTable &&
        !line.moneyRow &&
        repeatedBanners.has(normalizeMarginSignature(trimmed));

      if (matchesCustom || matchesBanner) {
        strippedCount++;
        continue;
      }
      kept.push(line);
    }
    return { page, lines: kept };
  });

  return { filtered, strippedCount };
}

function buildChartRegions(boxes: GraphicBox[], pageWidth: number): ChartRegion[] {
  const images: ChartRegion[] = [];
  const vectorCandidates: Array<{ x: number; y: number; right: number; bottom: number }> = [];

  for (const box of boxes) {
    if (box.kind === 'image') {
      images.push({
        kind: 'image',
        x: box.x,
        y: box.yFromTop,
        right: box.x + box.width,
        bottom: box.yFromTop + box.height,
      });
    } else if (box.width >= 4 && box.height >= 4) {
      vectorCandidates.push({
        x: box.x,
        y: box.yFromTop,
        right: box.x + box.width,
        bottom: box.yFromTop + box.height,
      });
    }
  }

  // Merge nearby vector boxes into connected clusters (e.g. chart frame + bars)
  const visited: boolean[] = Array.from({ length: vectorCandidates.length }, () => false);
  const vectorRegions: ChartRegion[] = [];
  const mergeMargin = 24;

  for (let i = 0; i < vectorCandidates.length; i++) {
    if (visited[i]) continue;
    visited[i] = true;
    const queue = [vectorCandidates[i]];
    let count = 0;
    let minX = Infinity;
    let minY = Infinity;
    let maxR = -Infinity;
    let maxB = -Infinity;

    while (queue.length > 0) {
      const curr = queue.pop()!;
      count++;
      minX = Math.min(minX, curr.x);
      minY = Math.min(minY, curr.y);
      maxR = Math.max(maxR, curr.right);
      maxB = Math.max(maxB, curr.bottom);

      for (let j = 0; j < vectorCandidates.length; j++) {
        if (visited[j]) continue;
        const other = vectorCandidates[j];
        const overlaps =
          other.x <= maxR + mergeMargin &&
          other.right >= minX - mergeMargin &&
          other.y <= maxB + mergeMargin &&
          other.bottom >= minY - mergeMargin;
        if (overlaps) {
          visited[j] = true;
          queue.push(other);
        }
      }
    }

    const width = maxR - minX;
    const height = maxB - minY;
    // A cluster with multiple graphic primitives or a compact standalone diagram box
    if (
      (count >= 2 && width >= 40 && height >= 30) ||
      (width >= 50 && height >= 40 && width < pageWidth * 0.72)
    ) {
      vectorRegions.push({
        kind: 'vector',
        x: minX,
        y: minY,
        right: maxR,
        bottom: maxB,
      });
    }
  }

  return [...images, ...vectorRegions];
}

function isAxisTickLine(text: string): boolean {
  const tokens = text.trim().split(/\s+/);
  if (tokens.length >= 2 && tokens.length <= 14) {
    const axisLikeCount = tokens.filter((t) => AXIS_TOKEN_RE.test(t)).length;
    if (axisLikeCount === tokens.length && tokens.every((t) => t.length <= 8)) {
      return true;
    }
  }
  return false;
}

function filterChartAndFigureLines(
  lines: VisualLine[],
  graphicBoxes: GraphicBox[],
  pageWidth: number,
): { kept: VisualLine[]; strippedCount: number } {
  const isNear = (line: VisualLine, reg: ChartRegion, pad: number) =>
    line.right >= reg.x - pad &&
    line.x <= reg.right + pad &&
    line.yFromTop + line.height >= reg.y - pad &&
    line.yFromTop <= reg.bottom + pad;
  const looseNumbers = lines.filter(
    (line) =>
      !line.figureTable &&
      line.text
        .trim()
        .split(/\s+/)
        .every((token) => AXIS_TOKEN_RE.test(token)),
  );
  const rawRegions = buildChartRegions(graphicBoxes, pageWidth);
  // Exclude bordered tables/frames containing prose lines so short table cells are preserved
  const regions = rawRegions.filter((reg) => {
    if (reg.kind !== 'vector') return true;
    // The ruling or shading of a table of figures, or a box around an amount, has none of the
    // loose numbers a chart has.
    const holdsFigures = lines.some(
      (line) => (line.figureTable || line.moneyRow) && isNear(line, reg, 0),
    );
    if (holdsFigures && looseNumbers.filter((line) => isNear(line, reg, 34)).length <= 2) {
      return false;
    }
    let proseOverlapCount = 0;
    for (const line of lines) {
      const t = line.text.trim();
      const isProse = t.length >= 42 || t.split(/\s+/).length >= 7;
      if (!isProse) continue;
      if (isNear(line, reg, 4)) {
        proseOverlapCount++;
        if (proseOverlapCount >= 2) return false;
      }
    }
    return true;
  });
  const axisRowIndices = new Set<number>();

  // Detect horizontal rows of separated short axis labels (e.g. "Q1"  "Q2"  "Q3"  "Q4")
  for (let i = 0; i < lines.length; i++) {
    const baseY = lines[i].baselineY;
    const rowIndices: number[] = [];
    for (let j = 0; j < lines.length; j++) {
      if (Math.abs(lines[j].baselineY - baseY) <= 4) {
        rowIndices.push(j);
      }
    }
    if (rowIndices.length >= 2) {
      const allShortAxisTokens = rowIndices.every((idx) => {
        const t = lines[idx].text.trim();
        return t.length <= 10 && AXIS_TOKEN_RE.test(t);
      });
      if (allShortAxisTokens) {
        for (const idx of rowIndices) axisRowIndices.add(idx);
      }
    }
  }

  let strippedCount = 0;
  const kept: VisualLine[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.text.trim();
    const endsWithSentencePunct = /[.!?]$/.test(trimmed);

    // Whatever the graphics around it, text in a table of figures is content.
    if (line.figureTable || (line.moneyRow?.labelled && !axisRowIndices.has(i))) {
      kept.push(line);
      continue;
    }

    // Check overlap with padded graphic/chart regions (34pt padding catches adjacent axis ticks)
    const insideOrNearChart = regions.some((reg) =>
      isNear(line, reg, reg.kind === 'vector' ? 34 : 14),
    );

    // Away from any graphic, a few loose numbers are more likely to be content than axis labels.
    const mayBeLooseTick =
      insideOrNearChart || (looseNumbers.length >= 3 && !isMoney(trimmed) && !line.moneyRow);

    if (mayBeLooseTick && (axisRowIndices.has(i) || isAxisTickLine(trimmed))) {
      strippedCount++;
      continue;
    }

    if (
      insideOrNearChart &&
      trimmed.length < 45 &&
      !endsWithSentencePunct &&
      !BULLET_LINE_RE.test(trimmed)
    ) {
      strippedCount++;
      continue;
    }

    // Isolated standalone numeric/percentage fragments (<= 6 chars) outside normal list items
    if (mayBeLooseTick && trimmed.length <= 6 && ISOLATED_NUMBER_RE.test(trimmed)) {
      strippedCount++;
      continue;
    }

    kept.push(line);
  }

  return { kept, strippedCount };
}

interface LeftCell {
  text: string;
  topY: number;
  bottomY: number;
  firstBaselineY: number;
  midY: number;
  colIndex: number;
}

interface ColumnCluster {
  minX: number;
  maxR: number;
  lines: VisualLine[];
}

function hasHorizontalRuleBetween(
  prev: VisualLine,
  curr: VisualLine,
  boxes: GraphicBox[],
  minRuleWidth: number,
): boolean {
  if (boxes.length === 0) return false;
  const minEdgeY = prev.yFromTop + prev.height * 0.5;
  const maxEdgeY = curr.baselineY - curr.height * 0.25;
  if (maxEdgeY <= minEdgeY) return false;

  for (const box of boxes) {
    if (box.kind !== 'vector' || box.width < minRuleWidth) continue;
    const topEdge = box.yFromTop;
    const bottomEdge = box.yFromTop + box.height;
    if (
      (topEdge >= minEdgeY && topEdge <= maxEdgeY) ||
      (bottomEdge >= minEdgeY && bottomEdge <= maxEdgeY)
    ) {
      return true;
    }
  }
  return false;
}

function clusterBandByXOverlap(bandLines: VisualLine[]): ColumnCluster[] {
  const sortedByX = [...bandLines].sort((a, b) => a.x - b.x || a.baselineY - b.baselineY);
  const clusters: ColumnCluster[] = [];

  for (const line of sortedByX) {
    const last = clusters[clusters.length - 1];
    if (!last || line.x > last.maxR - 1) {
      clusters.push({ minX: line.x, maxR: line.right, lines: [line] });
    } else {
      last.maxR = Math.max(last.maxR, line.right);
      last.lines.push(line);
    }
  }

  for (const cluster of clusters) {
    cluster.lines.sort((a, b) => a.baselineY - b.baselineY || a.x - b.x);
  }
  return clusters;
}

function isProseMultiColumnBand(clusters: ColumnCluster[]): boolean {
  const widths = clusters.map((c) => Math.max(1, c.maxR - c.minX));
  const counts = clusters.map((c) => c.lines.length);
  const minWidth = Math.min(...widths);
  const maxWidth = Math.max(...widths);
  const minCount = Math.min(...counts);
  const maxCount = Math.max(...counts);
  const totalLines = clusters.reduce((sum, c) => sum + c.lines.length, 0);
  const totalWords = clusters.reduce(
    (sum, c) =>
      sum + c.lines.reduce((w, l) => w + l.text.trim().split(/\s+/).filter(Boolean).length, 0),
    0,
  );
  const avgWordsPerLine = totalLines > 0 ? totalWords / totalLines : 0;

  return maxWidth < 1.6 * minWidth && minCount > 0.55 * maxCount && avgWordsPerLine > 3.8;
}

function groupLeftColumnCells(
  colLines: VisualLine[],
  colIndex: number,
  tableLeading: number,
  boxes: GraphicBox[],
  minRuleWidth: number,
): LeftCell[] {
  if (colLines.length === 0) return [];
  const cells: Array<{
    texts: string[];
    topY: number;
    bottomY: number;
    firstBaselineY: number;
    lastLine: VisualLine;
  }> = [];

  for (const line of colLines) {
    const trimmed = line.text.trim();
    if (!trimmed) continue;
    const prevCell = cells[cells.length - 1];
    if (!prevCell) {
      cells.push({
        texts: [trimmed],
        topY: line.yFromTop,
        bottomY: line.yFromTop + line.height,
        firstBaselineY: line.baselineY,
        lastLine: line,
      });
      continue;
    }

    const prevLine = prevCell.lastLine;
    const prevText = prevCell.texts[prevCell.texts.length - 1];
    const gap = line.baselineY - prevLine.baselineY;
    const ruleBetween = hasHorizontalRuleBetween(prevLine, line, boxes, minRuleWidth);
    const currStartsLowerOrParen = /^[a-z(]/.test(trimmed);
    const prevEndsConnector = /(?:\b(?:and|or)|[/-])$/i.test(prevText);

    if (
      !ruleBetween &&
      gap <= tableLeading * 1.45 &&
      (currStartsLowerOrParen || prevEndsConnector)
    ) {
      prevCell.texts.push(trimmed);
      prevCell.bottomY = Math.max(prevCell.bottomY, line.yFromTop + line.height);
      prevCell.lastLine = line;
    } else {
      cells.push({
        texts: [trimmed],
        topY: line.yFromTop,
        bottomY: line.yFromTop + line.height,
        firstBaselineY: line.baselineY,
        lastLine: line,
      });
    }
  }

  return cells.map((c) => ({
    text: c.texts.join(' '),
    topY: c.topY,
    bottomY: c.bottomY,
    firstBaselineY: c.firstBaselineY,
    midY: (c.topY + c.bottomY) / 2,
    colIndex,
  }));
}

function segmentRightColumnRows(
  rightLines: VisualLine[],
  rightColMinX: number,
  rightColMaxWidth: number,
  leftCells: LeftCell[],
  tableLeading: number,
  boxes: GraphicBox[],
  minRuleWidth: number,
): VisualLine[][] {
  if (rightLines.length === 0) return [];
  const rows: VisualLine[][] = [[rightLines[0]]];

  for (let i = 1; i < rightLines.length; i++) {
    const prev = rightLines[i - 1];
    const curr = rightLines[i];
    const currText = curr.text.trim();
    const prevText = prev.text.trim();
    const gap = curr.baselineY - prev.baselineY;

    const midSentence = !/[.!?:;”"')\]—]$/.test(prevText) && /^[a-z]/.test(currText);
    const prevTerminalPunct = /[.!?:;”"']$/.test(prevText);
    const prevShort = prev.right < rightColMinX + rightColMaxWidth * 0.85;
    const leftCellStartsHere =
      (prevTerminalPunct || prevShort) &&
      leftCells.some(
        (cell) => Math.abs(cell.firstBaselineY - curr.baselineY) <= 0.5 * tableLeading,
      );
    const ruleBetween = hasHorizontalRuleBetween(prev, curr, boxes, minRuleWidth);
    const largeGap = gap > tableLeading * 1.38;

    if (ruleBetween || (!midSentence && (leftCellStartsHere || largeGap))) {
      rows.push([curr]);
    } else {
      rows[rows.length - 1].push(curr);
    }
  }

  return rows;
}

function reorderTableBand(clusters: ColumnCluster[], boxes: GraphicBox[]): VisualLine[] {
  const rightCol = clusters[clusters.length - 1];
  const leftCols = clusters.slice(0, -1);
  const rightLines = rightCol.lines;
  const bandSpan = rightCol.maxR - clusters[0].minX;
  const minRuleWidth = Math.max(120, bandSpan * 0.45);

  const rightLeadings: number[] = [];
  for (let i = 1; i < rightLines.length; i++) {
    const gap = rightLines[i].baselineY - rightLines[i - 1].baselineY;
    const fs = Math.max(rightLines[i].fontSize, rightLines[i - 1].fontSize, 8);
    if (gap > fs * 0.7 && gap < fs * 2.2) {
      rightLeadings.push(gap);
    }
  }
  const rightFontSize = computeMedian(
    rightLines.map((l) => l.fontSize),
    10,
  );
  const tableLeading = computeMedian(rightLeadings, rightFontSize * 1.25);

  const leftCells: LeftCell[] = [];
  for (let c = 0; c < leftCols.length; c++) {
    leftCells.push(
      ...groupLeftColumnCells(leftCols[c].lines, c, tableLeading, boxes, minRuleWidth),
    );
  }

  const rightColMinX = Math.min(...rightLines.map((l) => l.x));
  const rightColMaxWidth = Math.max(100, rightCol.maxR - rightColMinX);
  const rows = segmentRightColumnRows(
    rightLines,
    rightColMinX,
    rightColMaxWidth,
    leftCells,
    tableLeading,
    boxes,
    minRuleWidth,
  );

  const rowBounds = rows.map((rLines) => ({
    topY: Math.min(...rLines.map((l) => l.yFromTop)),
    bottomY: Math.max(...rLines.map((l) => l.yFromTop + l.height)),
  }));

  const rowBuckets: LeftCell[][] = rows.map(() => []);
  for (const cell of leftCells) {
    let bestRowIdx = 0;
    if (rows.length > 1) {
      let assigned = false;
      for (let r = 0; r < rows.length; r++) {
        const upper = r === 0 ? -Infinity : (rowBounds[r - 1].bottomY + rowBounds[r].topY) / 2;
        const lower =
          r === rows.length - 1 ? Infinity : (rowBounds[r].bottomY + rowBounds[r + 1].topY) / 2;
        if (cell.midY >= upper && cell.midY < lower) {
          bestRowIdx = r;
          assigned = true;
          break;
        }
      }
      if (!assigned) {
        bestRowIdx = rows.length - 1;
      }
    }
    rowBuckets[bestRowIdx].push(cell);
  }

  const out: VisualLine[] = [];
  for (let r = 0; r < rows.length; r++) {
    const cellsForRow = [...rowBuckets[r]].sort(
      (a, b) => a.colIndex - b.colIndex || a.firstBaselineY - b.firstBaselineY,
    );
    const leftSlots = leftCols.map((_, colIdx) =>
      cellsForRow
        .filter((c) => c.colIndex === colIdx)
        .map((c) => c.text)
        .filter(Boolean)
        .join(' '),
    );
    const prefix = leftSlots.filter(Boolean).join(' ');
    const rLines = rows[r];
    for (let li = 0; li < rLines.length; li++) {
      const l = rLines[li];
      if (li === 0) {
        out.push({
          ...l,
          text: prefix ? `${prefix} ${l.text}` : l.text,
          x: rightColMinX,
          forceNewBlock: true,
          tableLeftCells: leftSlots,
          tableRightText: l.text,
        });
      } else {
        out.push({
          ...l,
          x: rightColMinX,
          isTableContinuation: true,
        });
      }
    }
  }
  return out;
}

function reorderBandLines(bandLines: VisualLine[], graphicBoxes: GraphicBox[]): VisualLine[] {
  if (bandLines.length < 3) {
    return bandLines;
  }

  const clusters = clusterBandByXOverlap(bandLines);
  if (clusters.length < 2 || !clusters.some((c) => c.lines.length >= 2)) {
    return bandLines;
  }

  if (isProseMultiColumnBand(clusters)) {
    const out: VisualLine[] = [];
    for (const cluster of clusters) {
      for (let i = 0; i < cluster.lines.length; i++) {
        out.push({
          ...cluster.lines[i],
          colLeft: cluster.minX,
          colRight: cluster.maxR,
          ...(i === 0 ? { forceNewBlock: true } : {}),
        });
      }
    }
    return out;
  }

  return reorderTableBand(clusters, graphicBoxes);
}

function lineSpansMultiColumnRowBelow(sorted: VisualLine[], idx: number): boolean {
  const line = sorted[idx];
  const hasSameBaselinePeer =
    (idx > 0 && Math.abs(sorted[idx - 1].baselineY - line.baselineY) <= 4) ||
    (idx + 1 < sorted.length && Math.abs(sorted[idx + 1].baselineY - line.baselineY) <= 4);
  if (hasSameBaselinePeer) return false;

  const lookaheadEnd = Math.min(sorted.length, idx + 16);
  for (let j = idx + 1; j < lookaheadEnd; j++) {
    const rowBaseY = sorted[j].baselineY;
    let coveredCount = 0;
    for (let k = j; k < lookaheadEnd && Math.abs(sorted[k].baselineY - rowBaseY) <= 4; k++) {
      if (sorted[k].x >= line.x - 4 && sorted[k].x <= line.right - 2) {
        coveredCount++;
      }
    }
    if (coveredCount >= 2) return true;
  }
  return false;
}

/** Orders a page's lines, laying out tables of figures row by row between the other text. */
function orderPageLines(
  lines: VisualLine[],
  pageWidth: number,
  graphicBoxes: GraphicBox[],
): VisualLine[] {
  const kept = new Set(lines);
  const tables = [...new Set(lines.map((line) => line.figureTable))]
    .filter((table) => table !== undefined)
    .sort((a, b) => a.top - b.top || a.left - b.left);
  let rest = lines.filter((line) => !line.figureTable);
  const result: VisualLine[] = [];

  for (const table of tables) {
    // Text above the table or to its left comes first; text to its right follows it.
    const comesFirst = (line: VisualLine) =>
      line.baselineY <= table.top + line.height * 0.5 ||
      (line.yFromTop < table.bottom && line.right <= table.left + 4);
    result.push(...orderLinesByColumns(rest.filter(comesFirst), pageWidth, graphicBoxes));
    rest = rest.filter((line) => !comesFirst(line));

    for (const segment of layOutTable(table, kept)) {
      segment.rows.forEach(({ line, cells }, i) => {
        result.push({
          ...line,
          text: cells.filter(Boolean).join(' '),
          x: table.left,
          right: table.right,
          forceNewBlock: true,
          isFigureRow: true,
          ...(segment.rows.length > 1
            ? {
                tableLeftCells: cells.slice(0, -1),
                tableRightText: cells[cells.length - 1],
                startsTable: i === 0 && segment.hasHeader,
              }
            : {}),
        });
      });
    }
  }
  result.push(...orderLinesByColumns(rest, pageWidth, graphicBoxes));
  return result;
}

function orderLinesByColumns(
  lines: VisualLine[],
  pageWidth: number,
  graphicBoxes: GraphicBox[] = [],
): VisualLine[] {
  if (lines.length < 4) {
    return [...lines].sort((a, b) => a.baselineY - b.baselineY || a.x - b.x);
  }

  const sorted = [...lines].sort((a, b) => a.baselineY - b.baselineY || a.x - b.x);
  const pageLeft = Math.min(...sorted.map((l) => l.x));
  const result: VisualLine[] = [];
  let band: VisualLine[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const line = sorted[i];
    const isFullWidthDivider =
      line.x <= pageLeft + 45 &&
      (line.right > pageWidth * 0.55 || lineSpansMultiColumnRowBelow(sorted, i));
    if (isFullWidthDivider) {
      result.push(...reorderBandLines(band, graphicBoxes));
      band = [];
      result.push(line);
    } else {
      band.push(line);
    }
  }
  result.push(...reorderBandLines(band, graphicBoxes));

  return result;
}

function computeMedian(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function joinWithDehyphenation(prevText: string, nextText: string, dehyphenate: boolean): string {
  const trimmedPrev = prevText.trimEnd();
  const trimmedNext = nextText.trimStart();
  if (!trimmedPrev) return trimmedNext;
  if (!trimmedNext) return trimmedPrev;

  if (dehyphenate && /[a-zA-Z]-$/.test(trimmedPrev) && /^[a-z]/.test(trimmedNext)) {
    return `${trimmedPrev.slice(0, -1)}${trimmedNext}`;
  }
  return `${trimmedPrev} ${trimmedNext}`;
}

function isHeadingLine(
  line: VisualLine,
  bodyFontSize: number,
  colWidth: number,
  localBodyFontSize?: number,
): boolean {
  const text = line.text.trim();
  if (!text || text.length > 110 || BULLET_LINE_RE.test(text)) return false;
  if (/[,;]$/.test(text)) return false;
  if (/^[a-z]/.test(text)) return false;

  const words = text.split(/\s+/);
  if (text.endsWith('.') && words.length >= 3) return false;
  if (!line.isBold && words.length > 12) return false;

  const isSignificantlyLarger =
    line.fontSize >= bodyFontSize * 1.15 &&
    (line.isBold || localBodyFontSize === undefined || line.fontSize >= localBodyFontSize * 1.12);
  const isCompactBold =
    line.isBold &&
    line.right - line.x < colWidth * 0.85 &&
    !text.endsWith('.') &&
    words.length <= 12;

  return isSignificantlyLarger || isCompactBold;
}

function computeLocalBodyFontSize(lines: VisualLine[], idx: number, fallback: number): number {
  const start = Math.max(0, idx - 8);
  const end = Math.min(lines.length, idx + 9);
  const samples: number[] = [];
  for (let j = start; j < end; j++) {
    const weight = Math.max(1, Math.min(8, Math.round(lines[j].text.length / 12)));
    for (let w = 0; w < weight; w++) samples.push(lines[j].fontSize);
  }
  return computeMedian(samples, fallback);
}

function reconstructPageBlocks(lines: VisualLine[], options: PdfToTextOptions): TextBlock[] {
  if (lines.length === 0) return [];

  if (!options.reconstructParagraphs) {
    return lines.map((line) => ({
      type:
        options.preserveBulletLists && BULLET_LINE_RE.test(line.text) ? 'list-item' : 'paragraph',
      text: line.text,
      startX: line.x,
    }));
  }

  // Weighted median body font size
  const fontSamples: number[] = [];
  for (const line of lines) {
    const weight = Math.max(1, Math.min(8, Math.round(line.text.length / 12)));
    for (let w = 0; w < weight; w++) fontSamples.push(line.fontSize);
  }
  const bodyFontSize = computeMedian(fontSamples, 11);

  // Median line-to-line vertical leading from consecutive same-column, similar-font lines
  const leadings: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1];
    const curr = lines[i];
    const gap = curr.baselineY - prev.baselineY;
    const horizOverlap = curr.right > prev.x && prev.right > curr.x;
    const maxFs = Math.max(curr.fontSize, prev.fontSize, 8);
    const similarX = Math.abs(curr.x - prev.x) <= maxFs * 1.2;
    const similarFont = Math.abs(curr.fontSize - prev.fontSize) <= 1.5;
    if (prev.isFigureRow || curr.isFigureRow) continue;
    if (horizOverlap && similarX && similarFont && gap > maxFs * 0.7 && gap < maxFs * 2.2) {
      leadings.push(gap);
    }
  }
  const medianLeading = computeMedian(leadings, bodyFontSize * 1.35);

  const sortedXs = [...lines].map((l) => l.x).sort((a, b) => a - b);
  const colLeft = sortedXs[Math.floor(sortedXs.length * 0.1)] ?? sortedXs[0];
  const colRight = Math.max(...lines.map((l) => l.right));
  const colWidth = Math.max(120, colRight - colLeft);

  const blocks: TextBlock[] = [];
  let prevLine: VisualLine | null = null;
  let activeBulletStartX = colLeft;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isBullet = options.preserveBulletLists && BULLET_LINE_RE.test(line.text);
    const localBodyFontSize = computeLocalBodyFontSize(lines, i, bodyFontSize);
    const isHeading =
      options.preserveHeadings && isHeadingLine(line, bodyFontSize, colWidth, localBodyFontSize);
    const prevBlock = blocks[blocks.length - 1];

    if (options.outputFormat === 'md' && line.tableLeftCells) {
      blocks.push({
        type: 'table-row',
        text: line.text,
        startX: line.x,
        tableCells: [...line.tableLeftCells, line.tableRightText ?? line.text],
        isClosed: line.isFigureRow,
        startsTable: line.startsTable,
      });
      prevLine = line;
      continue;
    }

    if (line.isFigureRow) {
      blocks.push({ type: 'paragraph', text: line.text, startX: line.x, isClosed: true });
      prevLine = line;
      continue;
    }

    if (
      options.outputFormat === 'md' &&
      line.isTableContinuation &&
      prevBlock?.type === 'table-row' &&
      prevBlock.tableCells &&
      prevBlock.tableCells.length > 0
    ) {
      const lastIdx = prevBlock.tableCells.length - 1;
      prevBlock.tableCells[lastIdx] = joinWithDehyphenation(
        prevBlock.tableCells[lastIdx],
        line.text,
        options.dehyphenate,
      );
      prevBlock.text = joinWithDehyphenation(prevBlock.text, line.text, options.dehyphenate);
      prevLine = line;
      continue;
    }

    // Text after a table row starts a new block (a Markdown row outputs only its cells).
    if (!prevBlock || !prevLine || prevBlock.isClosed || prevBlock.type === 'table-row') {
      blocks.push({
        type: isBullet ? 'list-item' : isHeading ? 'heading' : 'paragraph',
        text: line.text,
        startX: line.x,
      });
      if (isBullet) activeBulletStartX = line.x;
      prevLine = line;
      continue;
    }

    const baselineGap = line.baselineY - prevLine.baselineY;
    const columnReset = baselineGap < -bodyFontSize * 2;

    if (isBullet) {
      blocks.push({ type: 'list-item', text: line.text, startX: line.x });
      activeBulletStartX = line.x;
      prevLine = line;
      continue;
    }

    if (isHeading) {
      const sameHeadingStyle =
        !line.forceNewBlock &&
        prevBlock.type === 'heading' &&
        !columnReset &&
        Math.abs(line.fontSize - prevLine.fontSize) <= 1 &&
        baselineGap <= medianLeading * 1.45;
      if (sameHeadingStyle) {
        prevBlock.text = joinWithDehyphenation(prevBlock.text, line.text, options.dehyphenate);
      } else {
        blocks.push({ type: 'heading', text: line.text, startX: line.x });
      }
      prevLine = line;
      continue;
    }

    if (prevBlock.type === 'heading') {
      blocks.push({ type: 'paragraph', text: line.text, startX: line.x });
      prevLine = line;
      continue;
    }

    if (prevBlock.type === 'list-item' && options.preserveBulletLists) {
      const largeGap = baselineGap > Math.max(line.height * 1.48, medianLeading * 1.32);
      const returnedToMarginAfterSentence =
        line.x <= activeBulletStartX + bodyFontSize * 0.25 &&
        /[.!?:”"']$/.test(prevBlock.text.trim());
      const isIndentedContinuation = line.x > activeBulletStartX + bodyFontSize * 0.3;

      if (
        !line.forceNewBlock &&
        !columnReset &&
        !largeGap &&
        (isIndentedContinuation || !returnedToMarginAfterSentence)
      ) {
        prevBlock.text = joinWithDehyphenation(prevBlock.text, line.text, options.dehyphenate);
      } else {
        blocks.push({ type: 'paragraph', text: line.text, startX: line.x });
      }
      prevLine = line;
      continue;
    }

    // Active block is a body paragraph: decide whether to unwrap or start a new paragraph
    const prevTrimmed = prevLine.text.trim();
    const currTrimmed = line.text.trim();
    const effHeight = Math.max(line.height, line.fontSize, prevLine.height, prevLine.fontSize);
    const isMidSentenceContinuation =
      !/[.!?:;”"')\]—]$/.test(prevTrimmed) &&
      /^[a-z]/.test(currTrimmed) &&
      baselineGap <= Math.max(effHeight * 1.75, medianLeading * 1.65);

    const lineColLeft = prevLine.colLeft ?? colLeft;
    const lineColWidth =
      prevLine.colLeft !== undefined && prevLine.colRight !== undefined
        ? Math.max(40, prevLine.colRight - prevLine.colLeft)
        : colWidth;

    const largeVerticalGap =
      !isMidSentenceContinuation && baselineGap > Math.max(effHeight * 1.48, medianLeading * 1.32);
    const firstLineIndent =
      !isMidSentenceContinuation &&
      (/[.!?:;”"']$/.test(prevTrimmed) || prevLine.right < lineColLeft + lineColWidth * 0.82) &&
      /^[A-Z0-9"“'(]/.test(currTrimmed) &&
      line.x - lineColLeft > bodyFontSize * 1.15 &&
      line.x - lineColLeft <= bodyFontSize * 5.5 &&
      prevLine.x - lineColLeft <= bodyFontSize * 0.75;
    const endedEarlyWithPunct =
      prevLine.right < lineColLeft + lineColWidth * 0.78 && /[.!?։”"']$/.test(prevTrimmed);
    const fontSizeShifted = Math.abs(line.fontSize - prevLine.fontSize) / bodyFontSize > 0.14;

    if (
      line.forceNewBlock ||
      columnReset ||
      largeVerticalGap ||
      firstLineIndent ||
      endedEarlyWithPunct ||
      fontSizeShifted
    ) {
      blocks.push({ type: 'paragraph', text: line.text, startX: line.x });
    } else {
      prevBlock.text = joinWithDehyphenation(prevBlock.text, line.text, options.dehyphenate);
    }

    prevLine = line;
  }

  return blocks;
}

function escapeMarkdownCell(cell: string): string {
  return cell.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function formatBlockMarkdown(block: TextBlock): string {
  if (block.type === 'heading') {
    const cleanHeading = block.text.replace(/^#+\s*/, '').trim();
    return `## ${cleanHeading}`;
  }
  if (block.type === 'list-item') {
    return block.text.replace(/^[•●○▪▫◦‣⁃–—*]\s+/, '- ');
  }
  return block.text;
}

function joinBlocksToString(
  blocks: TextBlock[],
  separateAllLines: boolean,
  outputFormat: OutputTextFormat = 'txt',
): string {
  if (blocks.length === 0) return '';
  if (separateAllLines) {
    return blocks.map((b) => (outputFormat === 'md' ? formatBlockMarkdown(b) : b.text)).join('\n');
  }

  if (outputFormat === 'txt') {
    let out = blocks[0].text;
    for (let i = 1; i < blocks.length; i++) {
      const prev = blocks[i - 1];
      const curr = blocks[i];
      const separator = prev.type === 'list-item' && curr.type === 'list-item' ? '\n' : '\n\n';
      out += separator + curr.text;
    }
    return out;
  }

  const segments: Array<{ kind: 'list-item' | 'block'; text: string }> = [];
  let idx = 0;
  while (idx < blocks.length) {
    const block = blocks[idx];
    if (block.type === 'table-row' && block.tableCells && block.tableCells.length > 0) {
      const colCount = block.tableCells.length;
      const rows: string[][] = [block.tableCells];
      idx++;
      while (
        idx < blocks.length &&
        blocks[idx].type === 'table-row' &&
        blocks[idx].tableCells?.length === colCount
      ) {
        const cells = blocks[idx].tableCells!;
        if (blocks[idx].startsTable) {
          // Column names repeated on the next page continue the same table.
          if (cells.join('|') !== rows[0].join('|')) break;
        } else {
          rows.push(cells);
        }
        idx++;
      }

      const headerLine = `| ${rows[0].map(escapeMarkdownCell).join(' | ')} |`;
      const dividerLine = `| ${rows[0].map(() => '---').join(' | ')} |`;
      const bodyLines = rows.slice(1).map((r) => `| ${r.map(escapeMarkdownCell).join(' | ')} |`);
      segments.push({
        kind: 'block',
        text: [headerLine, dividerLine, ...bodyLines].join('\n'),
      });
      continue;
    }

    segments.push({
      kind: block.type === 'list-item' ? 'list-item' : 'block',
      text: formatBlockMarkdown(block),
    });
    idx++;
  }

  let mdOut = segments[0]?.text ?? '';
  for (let i = 1; i < segments.length; i++) {
    const prev = segments[i - 1];
    const curr = segments[i];
    const sep = prev.kind === 'list-item' && curr.kind === 'list-item' ? '\n' : '\n\n';
    mdOut += sep + curr.text;
  }
  return mdOut;
}

/**
 * Stage B: Formats an extracted PDF layout into clean plain text or Wiki Markdown with
 * reconstructed paragraphs, preserved bullet lists, de-hyphenation, and banner/chart stripping.
 */
export function formatExtractedLayout(
  doc: ExtractedDocumentLayout,
  partialOptions: Partial<PdfToTextOptions> = {},
): FormattedTextResult {
  const options: PdfToTextOptions = { ...DEFAULT_PDF_TO_TEXT_OPTIONS, ...partialOptions };
  const selectedPages = parsePageRange(options.pageRange, doc.totalPages);

  const activePages = doc.pages.filter((p) => selectedPages.has(p.pageNumber));
  let strippedItemsCount = 0;

  let pageLinesList = activePages.map((page) => {
    const { lines, rotatedSkipped } = clusterPageLines(page.items, options.skipChartsAndFigures);
    strippedItemsCount += rotatedSkipped;
    return { page, lines: markFigures(lines, page) };
  });

  if (options.stripHeadersAndFooters) {
    const stripped = stripHeadersAndFootersAcrossPages(pageLinesList);
    pageLinesList = stripped.filtered;
    strippedItemsCount += stripped.strippedCount;
  }

  const bannerStripped = stripMidPageBannersAndCustomPhrases(pageLinesList, options);
  pageLinesList = bannerStripped.filtered;
  strippedItemsCount += bannerStripped.strippedCount;

  const pageBlocksList: Array<{ pageNumber: number; blocks: TextBlock[] }> = pageLinesList.map(
    ({ page, lines }) => {
      let workingLines = lines;
      if (options.skipChartsAndFigures) {
        const filtered = filterChartAndFigureLines(workingLines, page.graphicBoxes, page.width);
        workingLines = filtered.kept;
        strippedItemsCount += filtered.strippedCount;
      }

      const ordered = orderPageLines(workingLines, page.width, page.graphicBoxes);
      const blocks = reconstructPageBlocks(ordered, options);
      return { pageNumber: page.pageNumber, blocks };
    },
  );

  let finalText = '';
  let paragraphCount = 0;

  if (options.includePageMarkers) {
    const pageStrings: string[] = [];
    for (const { pageNumber, blocks } of pageBlocksList) {
      const content = joinBlocksToString(
        blocks,
        !options.reconstructParagraphs,
        options.outputFormat,
      );
      paragraphCount += blocks.filter((b) => b.type !== 'list-item').length;
      const divider =
        options.outputFormat === 'md'
          ? `<!-- Page ${pageNumber} -->`
          : `--- Page ${pageNumber} ---`;
      if (content) {
        pageStrings.push(`${divider}\n\n${content}`);
      } else {
        pageStrings.push(divider);
      }
    }
    finalText = pageStrings.join('\n\n');
  } else {
    const mergedBlocks: TextBlock[] = [];
    for (const { blocks } of pageBlocksList) {
      if (blocks.length === 0) continue;

      if (options.reconstructParagraphs && mergedBlocks.length > 0) {
        const lastPrev = mergedBlocks[mergedBlocks.length - 1];
        const firstCurr = blocks[0];
        const endsWithTerminalPunct = /[.!?:”"']$/.test(lastPrev.text.trim());

        if (
          lastPrev.type === 'paragraph' &&
          firstCurr.type === 'paragraph' &&
          !endsWithTerminalPunct &&
          !lastPrev.isClosed &&
          !firstCurr.isClosed
        ) {
          lastPrev.text = joinWithDehyphenation(lastPrev.text, firstCurr.text, options.dehyphenate);
          mergedBlocks.push(...blocks.slice(1));
          continue;
        }
      }

      mergedBlocks.push(...blocks);
    }

    paragraphCount = mergedBlocks.filter((b) => b.type !== 'list-item').length;
    finalText = joinBlocksToString(
      mergedBlocks,
      !options.reconstructParagraphs,
      options.outputFormat,
    );
  }

  const trimmed = finalText.trim();
  const words = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const charCount = trimmed.length;
  const estimatedTokens = charCount > 0 ? Math.ceil(charCount / 4) : 0;

  return {
    text: trimmed,
    stats: {
      pagesProcessed: activePages.length,
      totalPages: doc.totalPages,
      paragraphCount,
      wordCount,
      charCount,
      estimatedTokens,
      strippedItemsCount,
    },
  };
}

export async function extractTextFromPdfBuffer(
  fileBuffer: ArrayBuffer,
  options: Partial<PdfToTextOptions> = {},
  onProgress?: (page: number, total: number) => void,
): Promise<FormattedTextResult> {
  const layout = await extractDocumentLayout(fileBuffer, onProgress);
  return formatExtractedLayout(layout, options);
}

function estimateTokens(text: string): number {
  return text.length > 0 ? Math.ceil(text.length / 4) : 0;
}

function isChunkHeadingBlock(block: string): boolean {
  const trimmed = block.trim();
  if (!trimmed || trimmed.includes('\n')) return false;
  if (/^#{1,4}\s+\S/.test(trimmed)) return true;
  if (trimmed.length > 105 || /[,;.]$/.test(trimmed) || BULLET_LINE_RE.test(trimmed)) {
    return false;
  }
  if (/^\d+(?:\.\d+)*\.?\s+[A-Z]/.test(trimmed)) return true;
  if (/^[A-Z0-9][A-Z0-9\s/&:-]{3,}$/.test(trimmed)) return true;
  return trimmed.split(/\s+/).length <= 8 && /^[A-Z]/.test(trimmed) && !/[|]/.test(trimmed);
}

function extractHeadingTitle(block: string, fallbackIndex: number): string {
  const cleaned = block.trim().replace(/^#{1,4}\s+/, '');
  return cleaned.slice(0, 70) || `Section ${fallbackIndex}`;
}

function slugifyChunkTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug || 'section';
}

/**
 * Splits extracted document text into sized chunks by section headings or token budgets
 * for Wiki chapters and smaller-context AI prompts.
 */
export function splitExtractedTextIntoChunks(
  text: string,
  options: TextChunkOptions,
): TextChunkItem[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const maxTokens = Math.max(200, options.maxTokensPerChunk || 8000);
  const ext = options.outputFormat === 'md' ? 'md' : 'txt';
  const baseName =
    (options.baseFileName ?? 'document').replace(/\.(pdf|txt|md)$/i, '').trim() || 'document';
  const blocks = trimmed.split(/\n{2,}/).filter((b) => b.trim().length > 0);

  const rawChunks: Array<{ title: string; blocks: string[] }> = [];
  let currentBlocks: string[] = [];
  let currentTokens = 0;
  let currentTitle = 'Introduction';

  const flushChunk = () => {
    if (currentBlocks.length === 0) return;
    rawChunks.push({ title: currentTitle, blocks: currentBlocks });
    currentBlocks = [];
    currentTokens = 0;
  };

  for (const block of blocks) {
    const blockTokens = estimateTokens(block) + 1;
    const isHeading = options.mode === 'headings' && isChunkHeadingBlock(block);

    if (isHeading && currentBlocks.length > 0 && currentTokens >= 120) {
      flushChunk();
      currentTitle = extractHeadingTitle(block, rawChunks.length + 1);
    } else if (isHeading && currentBlocks.length === 0) {
      currentTitle = extractHeadingTitle(block, rawChunks.length + 1);
    } else if (currentBlocks.length > 0 && currentTokens + blockTokens > maxTokens) {
      flushChunk();
      if (isHeading) {
        currentTitle = extractHeadingTitle(block, rawChunks.length + 1);
      } else {
        currentTitle = `Section ${rawChunks.length + 1} (continued)`;
      }
    }

    currentBlocks.push(block);
    currentTokens += blockTokens;
  }

  flushChunk();

  return rawChunks.map((chunk, idx) => {
    const index = idx + 1;
    const content = chunk.blocks.join('\n\n');
    const words = content.split(/\s+/).filter(Boolean).length;
    const slug = slugifyChunkTitle(chunk.title);
    const padded = String(index).padStart(2, '0');
    return {
      index,
      title: chunk.title,
      fileName: `${baseName}-chunk-${padded}-${slug}.${ext}`,
      content,
      wordCount: words,
      estimatedTokens: estimateTokens(content),
    };
  });
}
