import { PDFArray, PDFDocument, PDFName, PDFString, degrees, type PDFPage } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  addPageNumbersToPdf,
  applyWatermarkToPdf,
  editPdfBuffer,
  extractPdfNotes,
  imagesToPdfBuffer,
  removeWatermarkFromPdf,
  savePdfWithNotes,
  signPdfBuffer,
  type PdfNoteItem,
} from '../pdfSuiteEngine';
import { extractDocumentLayout } from '../pdfToTextEngine';
import { openPdfDocument } from '../pdfWorker';

const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

async function makePdf(size: [number, number], setup: (page: PDFPage, doc: PDFDocument) => void) {
  const doc = await PDFDocument.create();
  setup(doc.addPage(size), doc);
  return doc.save();
}

async function textPositions(bytes: Uint8Array) {
  const layout = await extractDocumentLayout(bytes.slice().buffer as ArrayBuffer);
  return layout.pages[0].items.map((item) => ({
    text: item.str,
    x: Math.round(item.x),
    y: Math.round(item.baselineY),
    isRotated: item.isRotated,
  }));
}

const note: PdfNoteItem = {
  id: 'note-(1)',
  pageNumber: 1,
  xPt: 60,
  yFromTopPt: 90,
  author: 'Reader',
  title: 'Title',
  contents: 'Hello',
  colorHex: '#aaff7f',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const tools: Array<[string, (bytes: Uint8Array) => Promise<Uint8Array>]> = [
  [
    'Page Numbers',
    (bytes) =>
      addPageNumbersToPdf(bytes, {
        position: 'top-right',
        format: 'page-n',
        startNumber: 1,
        fontSize: 11,
        marginPt: 24,
      }),
  ],
  [
    'Watermark',
    (bytes) =>
      applyWatermarkToPdf(bytes, {
        text: 'DRAFT',
        opacity: 0.5,
        fontSize: 30,
        rotationDeg: 0,
        position: 'bottom-center',
        colorHex: '#000000',
      }),
  ],
  [
    'Sign',
    (bytes) =>
      signPdfBuffer(bytes, {
        pageNumber: 1,
        signaturePngBytes: PNG,
        position: 'bottom-right',
        widthPt: 100,
        signerName: 'Jane',
        customXRatio: 0.3,
        customYRatio: 0.4,
      }),
  ],
  [
    'Edit',
    (bytes) =>
      editPdfBuffer(bytes, {
        operations: [
          {
            id: 'a',
            pageNumber: 1,
            kind: 'add-text',
            xPt: 70,
            yFromTopPt: 120,
            widthPt: 100,
            heightPt: 20,
            text: 'Added',
          },
        ],
      }),
  ],
  [
    'Notes badge',
    (bytes) => savePdfWithNotes(bytes, { notes: [note], burnVisiblePinBadges: true }),
  ],
];

// Every variant is displayed as a 500 x 700 page.
const variants: Array<[string, [number, number], (page: PDFPage) => void]> = [
  ['rotated 90', [700, 500], (page) => page.setRotation(degrees(90))],
  ['rotated 180', [500, 700], (page) => page.setRotation(degrees(180))],
  ['rotated 270', [700, 500], (page) => page.setRotation(degrees(270))],
  ['cropped', [600, 800], (page) => page.setCropBox(40, 60, 500, 700)],
  ['offset', [500, 700], (page) => page.setMediaBox(-30, 20, 500, 700)],
  ['scaled', [250, 350], (page) => page.node.set(PDFName.of('UserUnit'), page.doc.context.obj(2))],
  [
    'rotated and cropped',
    [900, 600],
    (page) => {
      page.setRotation(degrees(90));
      page.setCropBox(100, 50, 700, 500);
    },
  ],
];

describe('placement on rotated and cropped pages', () => {
  for (const [variant, size, setup] of variants) {
    it.each(tools)(`%s matches a plain page when the page is ${variant}`, async (_, apply) => {
      const expected = await textPositions(await apply(await makePdf([500, 700], () => {})));
      expect(expected.length).toBeGreaterThan(0);
      expect(await textPositions(await apply(await makePdf(size, setup)))).toEqual(expected);
    });

    it(`keeps sticky notes in place when the page is ${variant}`, async () => {
      const saved = await savePdfWithNotes(await makePdf(size, setup), { notes: [note] });
      const [restored] = await extractPdfNotes(saved);
      expect(restored).toMatchObject({ id: note.id, contents: 'Hello' });
      expect(restored.xPt).toBeCloseTo(60);
      expect(restored.yFromTopPt).toBeCloseTo(90);

      const task = openPdfDocument(saved.slice());
      const page = await (await task.promise).getPage(1);
      const { rect } = (await page.getAnnotations()).find((a) => a.subtype === 'Text');
      const viewport = page.getViewport({ scale: 1 });
      const [x1, y1] = viewport.convertToViewportPoint(rect[0], rect[1]);
      const [x2, y2] = viewport.convertToViewportPoint(rect[2], rect[3]);
      await task.destroy();
      expect(Math.min(x1, x2)).toBeCloseTo(60, 1);
      expect(Math.min(y1, y2)).toBeCloseTo(90, 1);
    });
  }
});

function addAnnotation(page: PDFPage, subtype: string, contents = '') {
  const { context } = page.doc;
  const ref = context.register(
    context.obj({
      Type: 'Annot',
      Subtype: subtype,
      Rect: [100, 100, 200, 120],
      Contents: PDFString.of(contents),
    }),
  );
  const popup = context.register(
    context.obj({ Type: 'Annot', Subtype: 'Popup', Parent: ref, Rect: [0, 0, 10, 10] }),
  );
  const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray) ?? context.obj([]);
  annots.push(ref);
  annots.push(popup);
  page.node.set(PDFName.of('Annots'), annots);
}

async function annotationTypes(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  const annots = doc.getPage(0).node.Annots();
  return (annots?.asArray() ?? []).map((ref) => {
    const dict = doc.context.lookup(ref) as unknown as { get(name: PDFName): PDFName };
    return dict.get(PDFName.of('Subtype')).asString().slice(1);
  });
}

describe('annotations', () => {
  it('does not duplicate highlight comments when notes are saved repeatedly', async () => {
    let bytes: Uint8Array = await makePdf([600, 800], (page) => {
      addAnnotation(page, 'Highlight', 'on a highlight');
      addAnnotation(page, 'Text', 'sticky');
    });
    for (let i = 0; i < 3; i++) {
      const notes = await extractPdfNotes(bytes);
      expect(notes.map((n) => [n.contents, n.markupType])).toEqual([
        ['on a highlight', 'Highlight'],
        ['sticky', undefined],
      ]);
      bytes = await savePdfWithNotes(bytes, { notes });
    }
    expect(await annotationTypes(bytes)).toEqual(['Highlight', 'Popup', 'Text', 'Popup']);
    const withoutNotes = await savePdfWithNotes(bytes, { notes: [] });
    expect(await annotationTypes(withoutNotes)).toEqual(['Highlight', 'Popup']);
  });

  it('removes only stamp and watermark annotations with watermarks', async () => {
    const bytes = await makePdf([600, 800], (page, doc) => {
      addAnnotation(page, 'Stamp');
      addAnnotation(page, 'Highlight', 'keep');
      addAnnotation(page, 'Watermark');
      doc.getForm().createTextField('keep').addToPage(page);
    });
    const result = await removeWatermarkFromPdf(bytes, { removeAnnotations: true });
    expect(result.removedAnnotations).toBe(2);
    expect(await annotationTypes(result.bytes)).toEqual(['Highlight', 'Popup', 'Widget']);
  });
});

it('sizes image pages by resolution, so compressed pages keep their size', async () => {
  const bytes = await imagesToPdfBuffer([{ name: 'a', bytes: PNG, mimeType: 'image/png' }], {
    pageSize: 'fit',
    orientation: 'auto',
    marginPt: 0,
    pixelsPerPoint: 0.01,
  });
  expect((await PDFDocument.load(bytes)).getPage(0).getSize()).toEqual({ width: 100, height: 100 });
});
