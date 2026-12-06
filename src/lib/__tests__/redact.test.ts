import { PDFDocument, PDFName, StandardFonts, degrees, type PDFPage } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { redactPdfBuffer, type RedactionArea } from '../pdfSuiteEngine';
import { openPdfDocument, pdfjsLib } from '../pdfWorker';

type Point = [number, number];

async function makePdf(setup: (page: PDFPage, doc: PDFDocument) => void | Promise<void>) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  page.setFont(await doc.embedFont(StandardFonts.Helvetica));
  await setup(page, doc);
  return doc.save();
}

function redact(bytes: Uint8Array, ...searchTerms: string[]) {
  return redactPdfBuffer(bytes, { searchTerms, scrubMetadata: true });
}

function contains(points: Point[], [x, y]: Point): boolean {
  const sides = points.map(([x1, y1], i) => {
    const [x2, y2] = points[(i + 1) % points.length];
    return (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1);
  });
  return sides.every((side) => side >= 0) || sides.every((side) => side <= 0);
}

/** Where PDF user-space points appear on the displayed page. */
async function toDisplay(bytes: Uint8Array, points: Point[]): Promise<Point[]> {
  const task = openPdfDocument(bytes.slice());
  const page = await (await task.promise).getPage(1);
  const viewport = page.getViewport({ scale: 1 });
  const result = points.map(([x, y]) => viewport.convertToViewportPoint(x, y) as Point);
  await task.destroy();
  return result;
}

/** Corners, in PDF user space, of the black polygons drawn into a PDF's first page. */
async function drawnPolygons(bytes: Uint8Array): Promise<number[][]> {
  const task = openPdfDocument(bytes.slice());
  const page = await (await task.promise).getPage(1);
  const ops = await page.getOperatorList();
  const boxes = ops.argsArray
    .filter((_, i) => ops.fnArray[i] === pdfjsLib.OPS.constructPath)
    .map((args) => Array.from(args[2] as Float32Array));
  await task.destroy();
  return boxes;
}

function covers(areas: RedactionArea[], points: Point[]): boolean {
  return points.every((point) => areas.some((area) => contains(area.points, point)));
}

describe('redactPdfBuffer', () => {
  // "SECRET" at 20pt Helvetica spans about x 100-181, y 700-714.
  const secretCorners: Point[] = [
    [100, 700],
    [181, 700],
    [181, 714],
    [100, 714],
  ];

  it.each([
    ['plain', () => {}],
    ['rotated 90', (page: PDFPage) => page.setRotation(degrees(90))],
    ['rotated 180', (page: PDFPage) => page.setRotation(degrees(180))],
    ['rotated 270', (page: PDFPage) => page.setRotation(degrees(270))],
    ['cropped', (page: PDFPage) => page.setCropBox(50, 50, 500, 700)],
    ['offset media box', (page: PDFPage) => page.setMediaBox(-40, 30, 600, 800)],
    [
      'scaled user unit',
      (page: PDFPage) => page.node.set(PDFName.of('UserUnit'), page.doc.context.obj(2)),
    ],
    [
      'rotated and cropped',
      (page: PDFPage) => {
        page.setRotation(degrees(90));
        page.setCropBox(50, 50, 500, 700);
      },
    ],
  ] as Array<[string, (page: PDFPage) => void]>)(
    'covers a matched word on a %s page',
    async (_, setup) => {
      const bytes = await makePdf((page) => {
        page.drawText('SECRET', { x: 100, y: 700, size: 20 });
        setup(page);
      });
      const result = await redact(bytes, 'secret');
      expect(result.redactedCount).toBe(1);
      // Secure output paints these areas on the rendered page.
      expect(covers(result.areas, await toDisplay(bytes, secretCorners))).toBe(true);
      // Cover-only output draws them into the PDF.
      const [[minX, minY, maxX, maxY]] = await drawnPolygons(result.bytes);
      expect(minX).toBeLessThanOrEqual(100);
      expect(minY).toBeLessThanOrEqual(700);
      expect(maxX).toBeGreaterThanOrEqual(181);
      expect(maxY).toBeGreaterThanOrEqual(714);
      expect(maxX - minX).toBeLessThan(100);
      expect(maxY - minY).toBeLessThan(40);
    },
  );

  it('follows angled text without blacking out its whole bounding box', async () => {
    const bytes = await makePdf((page) =>
      page.drawText('CONFIDENTIAL', { x: 100, y: 200, size: 60, rotate: degrees(45) }),
    );
    const { areas } = await redact(bytes, 'confidential');
    const [start, along, corner] = await toDisplay(bytes, [
      [100, 200],
      [380, 480],
      [380, 220],
    ]);
    expect(covers(areas, [start, along])).toBe(true);
    expect(covers(areas, [corner])).toBe(false);
  });

  it('places drawn boxes relative to the displayed page', async () => {
    const bytes = await makePdf((page) => page.setRotation(degrees(90)));
    const { bytes: covered } = await redactPdfBuffer(bytes, {
      searchTerms: [],
      // Bottom-left corner of the displayed (800 x 600) page.
      manualBoxes: [{ pageNumber: 1, xPt: 0, yPt: 0, widthPt: 100, heightPt: 50 }],
      scrubMetadata: true,
    });
    // Rotated 90 degrees clockwise, the displayed bottom left is the page's bottom right.
    expect((await drawnPolygons(covered))[0]).toEqual([550, 0, 600, 100]);
  });

  it('matches phrases that wrap, are hyphenated, or are drawn out of order', async () => {
    const bytes = await makePdf((page) => {
      page.drawText('Contact John', { x: 50, y: 700, size: 12 });
      page.drawText('Smith about this confi-', { x: 50, y: 686, size: 12 });
      page.drawText('dential file', { x: 50, y: 672, size: 12 });
      page.drawText('Doe', { x: 75, y: 500, size: 12 });
      page.drawText('unrelated', { x: 50, y: 400, size: 12 });
      page.drawText('Jane', { x: 45, y: 500, size: 12 });
    });
    const result = await redact(bytes, 'John Smith', 'confidential', 'Jane Doe');
    expect(result.unmatchedTerms).toEqual([]);
    expect(result.redactedCount).toBe(5);
    expect(covers(result.areas, await toDisplay(bytes, [[60, 404]]))).toBe(false);
  });

  it('treats search terms literally and reports the ones it could not find', async () => {
    const bytes = await makePdf((page) =>
      page.drawText('Ref A+B (2024) 123-45-6789', { x: 50, y: 700, size: 12 }),
    );
    const result = await redact(bytes, 'a+b (2024)', '123-45-6789', 'Missing Name', '.*', ' ');
    expect(result.unmatchedTerms).toEqual(['Missing Name', '.*']);
  });

  it('finds form field values and removes fields under a box', async () => {
    const bytes = await makePdf((page, doc) => {
      const ssn = doc.getForm().createTextField('ssn');
      ssn.setText('123-45-6789');
      ssn.addToPage(page, { x: 100, y: 600, width: 200, height: 30 });
      const other = doc.getForm().createTextField('other');
      other.setText('keep me');
      other.addToPage(page, { x: 100, y: 300, width: 200, height: 30 });
    });
    const result = await redact(bytes, '123-45-6789');
    expect(result.redactedCount).toBe(1);
    expect(
      covers(
        result.areas,
        await toDisplay(bytes, [
          [101, 601],
          [299, 629],
        ]),
      ),
    ).toBe(true);

    const task = openPdfDocument(result.bytes.slice());
    const annotations = await (await (await task.promise).getPage(1)).getAnnotations();
    await task.destroy();
    expect(annotations.map((annotation) => annotation.fieldName)).toEqual(['other']);
  });
});
