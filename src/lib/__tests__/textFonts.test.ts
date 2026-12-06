import { readFileSync } from 'node:fs';
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  applyWatermarkToPdf,
  editPdfBuffer,
  inspectPdfFormFields,
  signPdfBuffer,
} from '../pdfSuiteEngine';
import { extractDocumentLayout } from '../pdfToTextEngine';
import { setFontFileReader } from '../suite/textFonts';

const root = new URL('../../../', import.meta.url);
const MIXED = 'Łukasz Ωμέγα Жук 李さん 한국어 ok';

const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

beforeAll(() => {
  setFontFileReader((path) => {
    const file = path.startsWith('/pdfjs/')
      ? path.replace('/pdfjs/', 'node_modules/pdfjs-dist/')
      : path.includes('Nanum')
        ? 'node_modules/@expo-google-fonts/nanum-gothic/400Regular/NanumGothic_400Regular.ttf'
        : path.replace('/fonts/', 'assets/fonts/');
    return Promise.resolve(new Uint8Array(readFileSync(new URL(file, root))));
  });
});

async function blankPdf() {
  const doc = await PDFDocument.create();
  doc.addPage([600, 800]);
  return doc.save();
}

async function formPdf(value = '', multiline = false) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  for (const [i, name] of ['name', 'other'].entries()) {
    const field = doc.getForm().createTextField(name);
    if (multiline) field.enableMultiline();
    if (i === 0 && value) field.setText(value);
    field.addToPage(page, {
      x: 50,
      y: 600 - i * 100,
      width: 400,
      height: multiline ? 60 : 20,
      borderColor: rgb(0, 0, 0),
    });
  }
  const dropdown = doc.getForm().createDropdown('city');
  dropdown.addOptions(['Perth', 'Łódź', '東京']);
  dropdown.addToPage(page, { x: 50, y: 300, width: 200, height: 30 });
  return doc.save();
}

async function pageText(bytes: Uint8Array) {
  const layout = await extractDocumentLayout(bytes.slice().buffer as ArrayBuffer);
  return layout.pages[0].items.map((item) => item.str).join('');
}

const withoutSpaces = (text: string) => text.replace(/\s/g, '');

describe('text outside the built-in fonts', () => {
  it('is drawn by Edit, Watermark and Sign', async () => {
    const edited = await editPdfBuffer(await blankPdf(), {
      operations: [false, true].map((isBold, i) => ({
        id: String(i),
        pageNumber: 1,
        kind: 'add-text' as const,
        xPt: 50,
        yFromTopPt: 100 + i * 50,
        widthPt: 300,
        heightPt: 20,
        text: MIXED,
        isBold,
      })),
    });
    expect(withoutSpaces(await pageText(edited))).toBe(withoutSpaces(MIXED + MIXED));
    // Only the characters used are embedded, not the 6 MB of fonts.
    expect(edited.byteLength).toBeLessThan(100_000);

    const watermarked = await applyWatermarkToPdf(await blankPdf(), {
      text: MIXED,
      opacity: 1,
      fontSize: 20,
      rotationDeg: 0,
      position: 'top-center',
      colorHex: '#000000',
    });
    expect(withoutSpaces(await pageText(watermarked))).toBe(withoutSpaces(MIXED));

    const signed = await signPdfBuffer(await blankPdf(), {
      pageNumber: 1,
      signaturePngBytes: PNG,
      position: 'center',
      widthPt: 100,
      signerName: MIXED,
    });
    expect(withoutSpaces(await pageText(signed))).toBe(withoutSpaces(`Signed by ${MIXED}`));
  });

  it.each([false, true])(
    'is stored and shown in form fields (multiline: %s)',
    async (multiline) => {
      const form = await formPdf('', multiline);
      const formFieldValues = { name: MIXED, other: 'plain', city: '東京' };
      const filled = await editPdfBuffer(form, { operations: [], formFieldValues });
      expect((await inspectPdfFormFields(filled)).map((f) => f.value)).toEqual([
        MIXED,
        'plain',
        '東京',
      ]);
      // Flattening turns what the fields show into page text.
      const flattened = await editPdfBuffer(form, {
        operations: [],
        formFieldValues,
        flattenFormFields: true,
      });
      expect(withoutSpaces(await pageText(flattened))).toBe(withoutSpaces(`${MIXED}plain東京`));
    },
  );

  it('keeps typographic characters and the euro sign', async () => {
    const text = 'Nowák – “€50” • it’s…';
    const saved = await editPdfBuffer(await formPdf(), {
      operations: [],
      formFieldValues: { name: text },
    });
    expect((await inspectPdfFormFields(saved))[0].value).toBe(text);
  });

  it('leaves untouched form values alone', async () => {
    const saved = await editPdfBuffer(await formPdf('مرحبا'), {
      operations: [],
      formFieldValues: { name: 'مرحبا', other: 'x' },
    });
    expect((await inspectPdfFormFields(saved)).slice(0, 2).map((f) => f.value)).toEqual([
      'مرحبا',
      'x',
    ]);
  });

  it('reports characters no font covers instead of dropping them', async () => {
    await expect(
      editPdfBuffer(await formPdf(), { operations: [], formFieldValues: { name: 'Hi ש 😀' } }),
    ).rejects.toThrow(/"name".*ש 😀/);
  });
});
