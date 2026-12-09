/**
 * Finds tables of figures (statements, invoices, accounts) by their layout: rows with a text
 * label and amounts that line up in columns. Ruling and shading are not needed. The text engine
 * keeps these lines whatever its chart, header and banner filters say, and lays them out by row.
 */

interface TextPiece {
  str: string;
  x: number;
  width: number;
  fontSize: number;
}

export interface TableLine {
  text: string;
  x: number;
  right: number;
  yFromTop: number;
  baselineY: number;
  height: number;
  fontSize: number;
  isBold: boolean;
  items: TextPiece[];
}

export interface Region {
  x: number;
  y: number;
  right: number;
  bottom: number;
}

interface Cell<L> {
  text: string;
  x: number;
  right: number;
  line: L;
}

interface Row<L> {
  cells: Cell<L>[];
  baselineY: number;
  fontSize: number;
}

interface Column {
  x: number;
  right: number;
}

export interface FigureTable<L extends TableLine = TableLine> {
  lines: Set<L>;
  rows: Row<L>[];
  amountColumns: Column[];
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface TableSegment<L extends TableLine = TableLine> {
  hasHeader: boolean;
  rows: Array<{ line: L; cells: string[] }>;
}

const AMOUNT_RE =
  /^[(+\-−–]?\s*(?:[A-Z]{0,3}[$€£¥₹]|AUD|NZD|USD|GBP|EUR)?\s*[(+\-−–]?\s*(?:\d[\d,.'’]*(?:\s\d{3})*(?:,\d{2})?|\.\d+)\s*(?:%|[kmbc]|cr|dr)?\s*\)?\s*[-*†#^]?$/i;
const PLACEHOLDER_RE = /^(?:[$€£]?\s*[-–—]+|nil|n\/a)$/i;
const MONEY_RE = /[$€£¥₹]\s*[(+\-−–]?\s*\d|^\D*\d[\d,'’\s]*[.,]\d{2}\D*$/;
const YEAR_RE = /^(?:FY\s*)?(?:19|20)\d{2}$/i;
const PERIOD_RE =
  /^(?:Q[1-4]|FY\d{2,4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)$/i;
const CONNECTOR_END_RE = /(?:\b(?:and|or|of|from|the|to|for|in|on|by|with|less)|[/,&-])$/i;

const isAmount = (text: string) => AMOUNT_RE.test(text);
const isFigure = (text: string) => isAmount(text) || PLACEHOLDER_RE.test(text);
const isLabel = (text: string) =>
  /\p{L}.*\p{L}|\p{Lo}/u.test(text) && !isFigure(text) && !PERIOD_RE.test(text);
const isLongText = (text: string) => text.length >= 42 || text.split(/\s+/).length >= 7;
const startsMidSentence = (text: string) => /^[\p{Ll}(]/u.test(text);

/** An amount written like money: a currency sign or two decimal places. */
export function isMoney(text: string): boolean {
  const trimmed = text.trim();
  return isAmount(trimmed) && MONEY_RE.test(trimmed);
}

function median(values: number[], fallback: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? fallback;
}

/** Splits text drawn in one go with dot leaders or runs of spaces, e.g. "Interest .... 12.25". */
function splitPiece(piece: TextPiece): TextPiece[] {
  const parts = [...piece.str.matchAll(/(?:(?!\s{2}|\s*\.{3}).)+/g)].filter((m) =>
    /[^\s.]/.test(m[0]),
  );
  if (parts.length < 2) return [piece];
  const unit = piece.width / Math.max(1, piece.str.length);
  return parts.map((m) => {
    const lead = m[0].length - m[0].replace(/^[\s.]+(?=\S)/, '').length;
    const str = m[0].slice(lead).trim();
    return { ...piece, str, x: piece.x + (m.index + lead) * unit, width: str.length * unit };
  });
}

function cellsOf<L extends TableLine>(line: L, join: (items: L['items']) => string): Cell<L>[] {
  const groups: TextPiece[][] = [];
  for (const item of line.items) {
    if (!item.str.trim()) continue;
    const pieces = splitPiece(item);
    pieces.forEach((piece, i) => {
      const group = groups.at(-1);
      const prev = group?.at(-1);
      const separate =
        prev &&
        (i > 0 ||
          (piece.x - (prev.x + prev.width) >= piece.fontSize * 0.6 &&
            (isFigure(piece.str.trim()) || isFigure(prev.str.trim()))));
      if (group && !separate) group.push(piece);
      else groups.push([piece]);
    });
  }
  if (groups.length < 2) return [{ text: line.text.trim(), x: line.x, right: line.right, line }];
  return groups.map((group) => ({
    text: join(group as L['items']),
    x: group[0].x,
    right: Math.max(...group.map((piece) => piece.x + piece.width)),
    line,
  }));
}

function groupRows<L extends TableLine>(lines: L[], join: (items: L['items']) => string): Row<L>[] {
  const rows: Row<L>[] = [];
  for (const line of [...lines].sort((a, b) => a.baselineY - b.baselineY || a.x - b.x)) {
    const row = rows.at(-1);
    if (row && line.baselineY - row.baselineY <= Math.max(2, line.fontSize * 0.25)) {
      row.cells.push(...cellsOf(line, join));
      row.fontSize = Math.max(row.fontSize, line.fontSize);
    } else {
      rows.push({
        cells: cellsOf(line, join),
        baselineY: line.baselineY,
        fontSize: line.fontSize,
      });
    }
  }
  for (const row of rows) row.cells.sort((a, b) => a.x - b.x);
  return rows;
}

function linesUp(a: Column, b: Column): boolean {
  return (
    Math.abs(a.right - b.right) <= 4.5 ||
    Math.abs(a.x - b.x) <= 3 ||
    Math.abs(a.x + a.right - b.x - b.right) <= 6
  );
}

const overlap = (a: Column, b: Column) => Math.min(a.right, b.right) - Math.max(a.x, b.x);

function clusterColumns(cells: Column[]): Column[] {
  const columns: Column[] = [];
  for (const cell of [...cells].sort((a, b) => a.x - b.x)) {
    const last = columns.at(-1);
    if (last && cell.x <= last.right) last.right = Math.max(last.right, cell.right);
    else columns.push({ x: cell.x, right: cell.right });
  }
  return columns;
}

const amountsIn = <L>(row: Row<L>) => row.cells.filter((cell) => isAmount(cell.text));

function hasLabelledAmount<L>(row: Row<L>): boolean {
  const label = row.cells.findIndex((cell) => isLabel(cell.text));
  return label >= 0 && row.cells.slice(label + 1).some((cell) => isAmount(cell.text));
}

/** A row naming the columns: short text (or years) over at least one column of amounts. */
function isHeaderRow<L>(row: Row<L>, columns: Column[], left: number): boolean {
  if (row.cells.some((cell) => isAmount(cell.text) && !YEAR_RE.test(cell.text))) return false;
  if (row.cells.some((cell) => cell.text.length > 45 || /:\s*\S/.test(cell.text))) return false;
  const named = row.cells.filter(
    (cell) => cell.x > left + 10 && columns.some((column) => overlap(cell, column) > -6),
  );
  return named.length > 0 && (row.cells.length > 1 || columns.length === 1);
}

const isBoldRow = <L extends TableLine>(row: Row<L>) => row.cells.every((c) => c.line.isBold);

function buildTable<L extends TableLine>(
  allRows: Row<L>[],
  figureRows: Row<L>[],
): { table: FigureTable<L>; hasHeader: boolean } {
  const figureCells = figureRows.flatMap((row) => row.cells);
  const left = Math.min(...figureCells.map((cell) => cell.x));
  const amountColumns = clusterColumns(figureCells.filter((cell) => isFigure(cell.text)));
  // Text well to the right of the amounts on only some rows is a sidebar, not a column.
  const amountsRight = amountColumns[amountColumns.length - 1].right;
  const isFarRight = (cell: Cell<L>) => cell.x > amountsRight + 50;
  const isSidebar =
    figureRows.filter((row) => row.cells.some(isFarRight)).length <= figureRows.length / 2;
  let right = Math.max(
    ...figureCells.filter((cell) => !isSidebar || !isFarRight(cell)).map((cell) => cell.right),
  );
  const within = (row: Row<L>): Row<L> => {
    // Whole lines only, so no part of a line is left behind.
    const lines = new Set(
      row.cells
        .filter((cell) => cell.right >= left - 4 && cell.x <= right + 4)
        .map((cell) => cell.line),
    );
    return { ...row, cells: row.cells.filter((cell) => lines.has(cell.line)) };
  };

  const first = allRows.findIndex((row) => row.baselineY === figureRows[0].baselineY);
  const last = allRows.findIndex((row) => row.baselineY === figureRows.at(-1)!.baselineY);

  // Look for column names above, past any section headings ("Income") under them.
  let start = first;
  let below = figureRows[0];
  let skipped = 0;
  let hasHeader = false;
  for (let i = first - 1; i >= 0; i--) {
    const row = within(allRows[i]);
    if (row.cells.length === 0) continue;
    const gap = below.baselineY - row.baselineY;
    if (gap > Math.max(row.fontSize, below.fontSize) * (hasHeader ? 1.5 : 3.2)) break;
    if (Math.abs(row.fontSize - figureRows[0].fontSize) > 2.5) break;
    const named = row.cells.some((cell) => amountColumns.some((col) => overlap(cell, col) > 0));
    if (
      hasHeader
        ? named &&
          row.cells.every((cell) => cell.x > left + 10 && cell.text.length <= 30) &&
          isBoldRow(row) === isBoldRow(below)
        : isHeaderRow(row, amountColumns, left)
    ) {
      hasHeader = true;
      start = i;
      for (const cell of row.cells) right = Math.max(right, cell.right);
    } else if (hasHeader || row.cells.length > 1 || isLongText(row.cells[0].text)) {
      break;
    } else if (++skipped > 3) {
      break;
    }
    below = row;
  }

  // Include the rest of a label that wraps below the last row.
  let end = last;
  const next = allRows[last + 1] && within(allRows[last + 1]);
  if (
    next?.cells.length === 1 &&
    next.cells[0].x < amountColumns[0].x &&
    startsMidSentence(next.cells[0].text) &&
    !isLongText(next.cells[0].text) &&
    next.baselineY - allRows[last].baselineY <= next.fontSize * 1.5
  ) {
    end++;
  }

  const rows = allRows
    .slice(start, end + 1)
    .map(within)
    .filter((row) => row.cells.length > 0);
  const lines = new Set(rows.flatMap((row) => row.cells.map((cell) => cell.line)));
  const all = [...lines];
  const table = {
    lines,
    rows,
    amountColumns,
    left,
    right,
    top: Math.min(...all.map((line) => line.yFromTop)),
    bottom: Math.max(...all.map((line) => line.yFromTop + line.height)),
  };
  return { table, hasHeader };
}

export interface FigureScan<L extends TableLine = TableLine> {
  tables: FigureTable<L>[];
  /** Lines on the same row as an amount of money, and whether that row has a label. */
  moneyLines: Map<L, { labelled: boolean }>;
}

/** Finds the tables of figures on a page. `regions` are the page's graphics. */
export function scanFigures<L extends TableLine>(
  lines: L[],
  regions: Region[],
  join: (items: L['items']) => string,
): FigureScan<L> {
  const rows = groupRows(lines, join);
  const inRegion = (cell: Cell<L>, pad: number) =>
    regions.some(
      (region) =>
        cell.right >= region.x - pad &&
        cell.x <= region.right + pad &&
        cell.line.baselineY >= region.y - pad &&
        cell.line.yFromTop <= region.bottom + pad,
    );

  const moneyLines = new Map<L, { labelled: boolean }>();
  for (const row of rows) {
    if (!row.cells.some((cell) => isMoney(cell.text))) continue;
    const labelled = hasLabelledAmount(row);
    for (const cell of row.cells) moneyLines.set(cell.line, { labelled });
  }

  const groups: Row<L>[][] = [];
  rows.forEach((row, index) => {
    const amounts = amountsIn(row);
    if (amounts.length === 0) return;
    // Body text that happens to sit level with a chart's axis numbers isn't a label for them.
    const labels = row.cells.filter((cell) => isLabel(cell.text));
    if (
      labels.length > 0 &&
      labels.every((cell) => isLongText(cell.text) && !inRegion(cell, 0)) &&
      amounts.every((cell) => inRegion(cell, 34))
    ) {
      return;
    }

    const group = [...groups].reverse().find((candidate) => {
      const previous = candidate.at(-1)!;
      const gap = row.baselineY - previous.baselineY;
      const maxGap = row.cells.length > 1 ? 6.5 : 2.5;
      if (gap > Math.max(row.fontSize, previous.fontSize) * maxGap) return false;
      const known = candidate.slice(-6).flatMap(amountsIn);
      if (!amounts.some((cell) => known.some((other) => linesUp(cell, other)))) return false;
      const span = {
        x: Math.min(...previous.cells.map((cell) => cell.x)),
        right: Math.max(...previous.cells.map((cell) => cell.right)),
      };
      const between = rows
        .slice(rows.indexOf(previous) + 1, index)
        .flatMap((other) => other.cells.filter((cell) => overlap(cell, span) > 0));
      return !between.some(
        (cell) => isLongText(cell.text) && cell.right - cell.x > (span.right - span.x) * 0.6,
      );
    });
    if (group) group.push(row);
    else if (row.cells.length > 1) groups.push([row]);
  });

  const tables: FigureTable<L>[] = [];
  const taken = new Set<L>();
  for (const group of groups) {
    const { table, hasHeader } = buildTable(rows, group);
    const labelled = group.filter(hasLabelledAmount).length;
    const unlabelledTable =
      group.length >= 3 &&
      group.filter((row) => row.cells.length > 1).length >= 3 &&
      (hasHeader || !group.some((row) => amountsIn(row).some((cell) => inRegion(cell, 34))));
    if (labelled < 2 && !(labelled === 1 && hasHeader) && !unlabelledTable) continue;
    if ([...table.lines].some((line) => taken.has(line))) {
      // Two tables claim the same lines: keep one, and only the new lines of the other.
      table.rows = table.rows
        .map((row) => ({ ...row, cells: row.cells.filter((cell) => !taken.has(cell.line)) }))
        .filter((row) => row.cells.length > 0);
      table.lines = new Set(table.rows.flatMap((row) => row.cells.map((cell) => cell.line)));
      if (table.lines.size === 0) continue;
    }
    for (const line of table.lines) taken.add(line);
    tables.push(table);
  }
  return { tables, moneyLines };
}

/** Lays a table out as rows of cells. Lines missing from `kept` are left out. */
export function layOutTable<L extends TableLine>(
  table: FigureTable<L>,
  kept: ReadonlySet<L>,
): TableSegment<L>[] {
  const { amountColumns, left } = table;
  const rows = table.rows
    .map((row) => ({ ...row, cells: row.cells.filter((cell) => kept.has(cell.line)) }))
    .filter((row) => row.cells.length > 0);
  const figureRows = rows.filter((row) => amountsIn(row).length > 0);

  const amountColumnOf = (cell: Column) =>
    amountColumns.find((column) => {
      const centre = (cell.x + cell.right) / 2;
      return centre >= column.x - 4 && centre <= column.right + 4;
    });
  const slotOf = (cell: Column) => amountColumns.filter((column) => column.x < cell.x).length;
  const labelCells = figureRows
    .flatMap((row) => row.cells)
    .filter((cell) => !isFigure(cell.text) && !amountColumnOf(cell));
  const textColumns = [...new Set(labelCells.map(slotOf))].flatMap((slot) =>
    clusterColumns(labelCells.filter((cell) => slotOf(cell) === slot)),
  );
  const columns = [...amountColumns, ...textColumns].sort((a, b) => a.x - b.x);

  const columnOf = (cell: Cell<L>, isHeader: boolean): number => {
    const byOverlap = (options: Column[]) =>
      options.reduce((best, column) =>
        overlap(cell, column) > overlap(cell, best) ? column : best,
      );
    if (isFigure(cell.text)) return columns.indexOf(byOverlap(amountColumns));
    if (isHeader) return columns.indexOf(byOverlap(columns));
    const amountColumn = amountColumnOf(cell);
    if (amountColumn) return columns.indexOf(amountColumn);
    const options = textColumns.length > 0 ? textColumns : columns;
    return columns.indexOf(
      options.reduce((best, column) =>
        Math.abs(column.x - cell.x) < Math.abs(best.x - cell.x) ? column : best,
      ),
    );
  };
  const addCells = (target: string[], row: Row<L>, isHeader: boolean) => {
    for (const cell of row.cells) {
      const index = columnOf(cell, isHeader);
      target[index] = target[index] ? `${target[index]} ${cell.text}` : cell.text;
    }
  };

  const gaps = figureRows.slice(1).map((row, i) => row.baselineY - figureRows[i].baselineY);
  const usualGap = median(gaps, (rows[0]?.fontSize ?? 10) * 1.8);
  const segments: TableSegment<L>[] = [];
  let previous: Row<L> | undefined;
  let previousIsHeader = false;
  let wrapped: Row<L>[] = [];

  rows.forEach((row, i) => {
    const hasAmounts = row.cells.some((cell) => isAmount(cell.text) && !YEAR_RE.test(cell.text));
    const named = row.cells.filter((cell) => cell.x > left + 10 && amountColumnOf(cell));
    const isHeader =
      !hasAmounts &&
      !row.cells.some((cell) => PLACEHOLDER_RE.test(cell.text)) &&
      rows.slice(i + 1).some((other) => amountsIn(other).length > 0) &&
      (i === 0 || previousIsHeader
        ? isHeaderRow(row, amountColumns, left) || named.length > 0
        : isHeaderRow(row, amountColumns, left) &&
          (named.length >= 2 || (named.length === 1 && isBoldRow(row) && !isBoldRow(previous!))));
    const segment = segments.at(-1);

    if (isHeader) {
      const cells = columns.map(() => '');
      if (segment && previousIsHeader) {
        addCells(segment.rows.at(-1)!.cells, row, true);
      } else {
        addCells(cells, row, true);
        segments.push({ hasHeader: true, rows: [{ line: row.cells[0].line, cells }] });
      }
      previous = row;
      previousIsHeader = true;
      return;
    }

    const only = row.cells.length === 1 && !isFigure(row.cells[0].text) ? row.cells[0] : undefined;
    if (only && !amountColumnOf(only)) {
      const next = rows[i + 1];
      const gapAbove = previous ? row.baselineY - previous.baselineY : Infinity;
      const gapBelow = next ? next.baselineY - row.baselineY : Infinity;
      const sameStyle = (other: Row<L>) => other.cells[0].line.isBold === only.line.isBold;
      // The rest of the label above, e.g. "Franked dividends" / "(listed companies)".
      if (
        segment &&
        previous &&
        !previousIsHeader &&
        wrapped.length === 0 &&
        sameStyle(previous) &&
        gapAbove <= usualGap * 1.05 &&
        (startsMidSentence(only.text) || (gapAbove < usualGap * 0.8 && gapBelow > gapAbove * 1.15))
      ) {
        addCells(segment.rows.at(-1)!.cells, row, false);
        previous = row;
        return;
      }
      // The start of the label below, e.g. "Distributions from" / "trusts   12.25".
      if (
        next &&
        sameStyle(next) &&
        gapBelow <= usualGap * 1.05 &&
        !isFigure(next.cells[0].text) &&
        (startsMidSentence(next.cells[0].text) || CONNECTOR_END_RE.test(only.text))
      ) {
        wrapped.push(row);
        previous = row;
        previousIsHeader = false;
        return;
      }
    }

    const cells = columns.map(() => '');
    for (const part of [...wrapped, row]) addCells(cells, part, false);
    const entry = { line: (wrapped[0] ?? row).cells[0].line, cells };
    wrapped = [];
    if (segment) segment.rows.push(entry);
    else segments.push({ hasHeader: false, rows: [entry] });
    previous = row;
    previousIsHeader = false;
  });
  return segments;
}
