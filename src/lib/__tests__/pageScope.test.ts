import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFString,
  StandardFonts,
  decodePDFRawStream,
} from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  buildZipArchive,
  extractPagesFromPdf,
  mergePdfBuffers,
  rearrangePdfPages,
  splitPdfBuffer,
} from '../pdfOrganizeEngine';

/** Three pages linked to each other, with a text field on each and one field on pages 1 and 3. */
async function linkedPdf(prefix = ''): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = [1, 2, 3].map((n) => {
    const page = doc.addPage([400, 400]);
    page.drawText(`${prefix}BODY${n}`, { x: 40, y: 300, size: 12, font });
    return page;
  });
  const form = doc.getForm();
  const shared = form.createTextField('shared');
  pages.forEach((page, i) => {
    const field = form.createTextField(`person.field${i + 1}`);
    field.setText(`${prefix}VALUE${i + 1}`);
    field.addToPage(page, { x: 40, y: 200, width: 120, height: 20 });
    if (i !== 1) shared.addToPage(page, { x: 40, y: 150, width: 120, height: 20 });
    const links = pages.map((target) =>
      doc.context.register(
        doc.context.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: [0, 0, 10, 10],
          Dest: [target.ref, 'Fit'],
        }),
      ),
    );
    const annots = page.node.lookup(PDFName.of('Annots'), PDFArray);
    links.forEach((link) => annots.push(link));
  });
  return doc.save();
}

/** Everything in the file as text, with streams decoded and hex strings readable. */
async function contentsOf(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  const parts = doc.context.enumerateIndirectObjects().map(([, object]) => {
    if (!(object instanceof PDFRawStream)) return object.toString();
    return new TextDecoder('latin1').decode(decodePDFRawStream(object).decode());
  });
  return parts.join('\n').replace(/<([0-9A-Fa-f]+)>/g, (_, hex: string) =>
    (hex.match(/../g) ?? [])
      .map((pair) => String.fromCharCode(parseInt(pair, 16)))
      .join('')
      .replaceAll('\0', ''),
  );
}

async function fieldsOf(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  return Object.fromEntries(
    doc
      .getForm()
      .getFields()
      .map((field) => [field.getName(), doc.getForm().getTextField(field.getName()).getText()]),
  );
}

/** For each page, the page number each link goes to (0 when it goes nowhere). */
async function linkTargets(bytes: Uint8Array): Promise<number[][]> {
  const doc = await PDFDocument.load(bytes);
  const refs = doc.getPages().map((page) => page.ref);
  return doc.getPages().map((page) =>
    page.node
      .lookup(PDFName.of('Annots'), PDFArray)
      .asArray()
      .map((ref) => doc.context.lookup(ref, PDFDict))
      .filter((annot) => annot.has(PDFName.of('Dest')))
      .map(
        (annot) =>
          refs.findIndex((ref) => ref === annot.lookup(PDFName.of('Dest'), PDFArray).get(0)) + 1,
      ),
  );
}

describe('removed pages', () => {
  it.each([
    [
      'Split',
      async (pdf: Uint8Array) =>
        (await splitPdfBuffer(pdf, { mode: 'extract-single', rangeInput: '1,3' }))[0].bytes,
    ],
    ['Extract', (pdf: Uint8Array) => extractPagesFromPdf(pdf, [1, 3])],
    [
      'Rearrange',
      (pdf: Uint8Array) =>
        rearrangePdfPages(pdf, [{ originalPageNumber: 1 }, { originalPageNumber: 3 }]),
    ],
  ])('%s leaves nothing from them in the file', async (_tool, run) => {
    const source = await linkedPdf();
    expect(await contentsOf(source)).toContain('BODY2');
    expect(await contentsOf(source)).toContain('VALUE2');

    const result = await run(source);
    const contents = await contentsOf(result);
    expect(contents).toContain('BODY1');
    expect(contents).toContain('BODY3');
    expect(contents).not.toContain('BODY2');
    expect(contents).not.toContain('VALUE2');
    expect(contents).not.toContain('PDFtextPageTag');
    expect(await fieldsOf(result)).toEqual({
      shared: undefined,
      'person.field1': 'VALUE1',
      'person.field3': 'VALUE3',
    });
    expect(await linkTargets(result)).toEqual([
      [1, 0, 2],
      [1, 0, 2],
    ]);
  });

  it('splits every page into a file of its own', async () => {
    const outputs = await splitPdfBuffer(await linkedPdf(), { mode: 'every-page' });
    for (const [i, output] of outputs.entries()) {
      const contents = await contentsOf(output.bytes);
      for (const n of [1, 2, 3]) {
        expect(contents.includes(`BODY${n}`)).toBe(n === i + 1);
        expect(contents.includes(`VALUE${n}`)).toBe(n === i + 1);
      }
    }
  });

  it('are not brought back by duplicating a page that links to them', async () => {
    const result = await rearrangePdfPages(await linkedPdf(), [
      { originalPageNumber: 1 },
      { originalPageNumber: 1 },
    ]);
    const contents = await contentsOf(result);
    expect(contents).not.toContain('BODY2');
    expect(contents).not.toContain('VALUE2');
    expect(contents).not.toContain('VALUE3');
    expect(await fieldsOf(result)).toMatchObject({
      'person.field1': 'VALUE1',
      'person_2.field1': 'VALUE1',
    });
  });

  it('take their accessibility text with them', async () => {
    const doc = await PDFDocument.load(await linkedPdf());
    const { context } = doc;
    const root = context.nextRef();
    const tags = doc
      .getPages()
      .map((page, i) =>
        context.register(
          context.obj({ S: 'P', P: root, Pg: page.ref, K: 0, Alt: PDFString.of(`ALT${i + 1}`) }),
        ),
      );
    context.assign(root, context.obj({ Type: 'StructTreeRoot', K: tags }));
    doc.catalog.set(PDFName.of('StructTreeRoot'), root);
    const result = await rearrangePdfPages(await doc.save(), [
      { originalPageNumber: 3 },
      { originalPageNumber: 1 },
    ]);
    const contents = await contentsOf(result);
    expect(contents).toContain('ALT1');
    expect(contents).toContain('ALT3');
    expect(contents).not.toContain('ALT2');
  });
});

describe('merging', () => {
  it('keeps form fields, their separate values, and working links', async () => {
    const merged = await mergePdfBuffers([await linkedPdf('A'), await linkedPdf('B')]);
    expect(await fieldsOf(merged)).toEqual({
      shared: undefined,
      shared_2: undefined,
      'person.field1': 'AVALUE1',
      'person.field2': 'AVALUE2',
      'person.field3': 'AVALUE3',
      'person_2.field1': 'BVALUE1',
      'person_2.field2': 'BVALUE2',
      'person_2.field3': 'BVALUE3',
    });
    expect(await linkTargets(merged)).toEqual([
      ...Array.from({ length: 3 }, () => [1, 2, 3]),
      ...Array.from({ length: 3 }, () => [4, 5, 6]),
    ]);
  });
});

it('gives ZIP entries with the same name different names', () => {
  const bytes = new Uint8Array([1]);
  const zip = buildZipArchive(
    ['a.txt', 'A.txt', 'a.txt', 'b.c.md'].map((fileName) => ({ fileName, bytes })),
  );
  const text = new TextDecoder('latin1').decode(zip);
  for (const expected of ['a.txt', 'A (2).txt', 'a (3).txt', 'b.c.md']) {
    expect(text).toContain(expected);
  }
});
