import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  StandardFonts,
} from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { rearrangePdfPages } from '../pdfOrganizeEngine';
import { compressPdfBuffer, unlockPdfBuffer } from '../pdfSuiteEngine';
import { extractDocumentLayout } from '../pdfToTextEngine';

/** Three pages ("Page ONE/TWO/THREE"), bookmarks to each, a form field, an attachment, an orphan. */
async function makeStructuredPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Structured Fixture');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const label of ['ONE', 'TWO', 'THREE']) {
    doc.addPage([400, 300]).drawText(`Page ${label}`, { x: 40, y: 150, size: 24, font });
  }
  const ctx = doc.context;
  const pages = doc.getPages();
  const outlinesRef = ctx.nextRef();
  const itemRefs = pages.map(() => ctx.nextRef());
  pages.forEach((page, i) => {
    ctx.assign(
      itemRefs[i],
      ctx.obj({
        Title: PDFString.of(`Chapter ${i + 1}`),
        Parent: outlinesRef,
        Dest: [page.ref, 'Fit'],
        ...(i > 0 ? { Prev: itemRefs[i - 1] } : {}),
        ...(i < pages.length - 1 ? { Next: itemRefs[i + 1] } : {}),
      }),
    );
  });
  ctx.assign(
    outlinesRef,
    ctx.obj({ Type: 'Outlines', First: itemRefs[0], Last: itemRefs[2], Count: 3 }),
  );
  doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
  doc.getForm().createTextField('applicant.name').addToPage(pages[0], { x: 40, y: 40 });
  await doc.attach(new TextEncoder().encode('attached notes'), 'notes.txt', {
    mimeType: 'text/plain',
  });
  ctx.register(ctx.stream(new Uint8Array(200_000).fill(7))); // unreferenced orphan
  return doc.save({ useObjectStreams: false });
}

function bookmarkTitles(doc: PDFDocument): string[] {
  const outlines = doc.catalog.lookup(PDFName.of('Outlines'), PDFDict);
  const titles: string[] = [];
  let item = outlines.lookup(PDFName.of('First')) as PDFDict | undefined;
  while (item instanceof PDFDict) {
    const title = item.lookup(PDFName.of('Title'));
    if (title instanceof PDFString || title instanceof PDFHexString)
      titles.push(title.decodeText());
    item = item.lookup(PDFName.of('Next')) as PDFDict | undefined;
  }
  return titles;
}

async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const layout = await extractDocumentLayout(bytes.slice().buffer as ArrayBuffer);
  return layout.pages.map((page) => page.items.map((item) => item.str).join(' '));
}

describe('document structure is preserved', () => {
  it('Compress keeps bookmarks, forms, attachments and title, and drops orphaned objects', async () => {
    const source = await makeStructuredPdf();
    const result = await compressPdfBuffer(source, { level: 'balanced', stripMetadata: false });
    const doc = await PDFDocument.load(result.bytes);
    expect(doc.getTitle()).toBe('Structured Fixture');
    expect(bookmarkTitles(doc)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
    expect(doc.getForm().getTextField('applicant.name')).toBeDefined();
    expect(doc.getAttachments().map((a) => a.name)).toEqual(['notes.txt']);
    expect(result.compressedBytes).toBeLessThan(source.byteLength - 150_000);
    expect(result.pageCount).toBe(3);
  });

  it('Rearrange reorders and rotates in place, keeping structure', async () => {
    const source = await makeStructuredPdf();
    const out = await rearrangePdfPages(source, [
      { originalPageNumber: 3 },
      { originalPageNumber: 1, rotationDelta: 90 },
      { originalPageNumber: 2 },
    ]);
    const doc = await PDFDocument.load(out);
    expect(await pageTexts(out)).toEqual(['Page THREE', 'Page ONE', 'Page TWO']);
    expect(doc.getPage(1).getRotation().angle).toBe(90);
    expect(bookmarkTitles(doc)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
    expect(doc.getForm().getTextField('applicant.name')).toBeDefined();
    expect(doc.getAttachments()).toHaveLength(1);
  });

  it('Rearrange removes deleted pages from the file even when bookmarks pointed at them', async () => {
    const source = await makeStructuredPdf();
    const out = await rearrangePdfPages(source, [
      { originalPageNumber: 1 },
      { originalPageNumber: 3 },
    ]);
    expect(await pageTexts(out)).toEqual(['Page ONE', 'Page THREE']);
    // No page object for page TWO remains anywhere in the file.
    const doc = await PDFDocument.load(out);
    let pageObjects = 0;
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFDict && obj.lookup(PDFName.of('Type')) === PDFName.of('Page'))
        pageObjects++;
    }
    expect(pageObjects).toBe(2);
    expect(bookmarkTitles(doc)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
  });

  it('Rearrange duplicates pages and keeps attributes inherited from a nested page tree', async () => {
    // Move pages 2–3 under an intermediate Pages node that supplies their MediaBox.
    const doc = await PDFDocument.load(await makeStructuredPdf());
    const ctx = doc.context;
    const rootRef = doc.catalog.get(PDFName.of('Pages')) as PDFRef;
    const root = ctx.lookup(rootRef, PDFDict);
    const [p1, p2, p3] = doc.getPages();
    const midRef = ctx.register(
      ctx.obj({
        Type: 'Pages',
        Parent: rootRef,
        Kids: [p2.ref, p3.ref],
        Count: 2,
        MediaBox: [0, 0, 500, 700],
      }),
    );
    for (const page of [p2, p3]) {
      page.node.delete(PDFName.of('MediaBox'));
      page.node.set(PDFName.of('Parent'), midRef);
    }
    root.set(PDFName.of('Kids'), ctx.obj([p1.ref, midRef]));
    root.set(PDFName.of('Count'), PDFNumber.of(3));
    const nested = await doc.save({ useObjectStreams: false });

    const out = await rearrangePdfPages(nested, [
      { originalPageNumber: 2 },
      { originalPageNumber: 1 },
      { originalPageNumber: 2 },
    ]);
    const result = await PDFDocument.load(out);
    expect(await pageTexts(out)).toEqual(['Page TWO', 'Page ONE', 'Page TWO']);
    expect(result.getPages().map((p) => p.getSize())).toEqual([
      { width: 500, height: 700 },
      { width: 400, height: 300 },
      { width: 500, height: 700 },
    ]);
    const kids = result.catalog
      .lookup(PDFName.of('Pages'), PDFDict)
      .lookup(PDFName.of('Kids'), PDFArray);
    expect(kids.size()).toBe(3);
  });

  it('removing restriction markers keeps the whole document', async () => {
    const doc = await PDFDocument.load(await makeStructuredPdf());
    doc.setKeywords(['report', 'pdftext-shield:print=no', 'pdftext-shield:copy=no']);
    const out = await unlockPdfBuffer(await doc.save());
    const result = await PDFDocument.load(out);
    expect(result.getKeywords()).toBe('report');
    expect(bookmarkTitles(result)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
    expect(result.getAttachments()).toHaveLength(1);
  });
});
