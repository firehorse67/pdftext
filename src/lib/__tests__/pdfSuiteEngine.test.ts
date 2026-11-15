import { PDFArray, PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  addPageNumbersToPdf,
  applyWatermarkToPdf,
  compressPdfBuffer,
  editPdfBuffer,
  imagesToPdfBuffer,
  inspectPdfFormFields,
  inspectPdfSecurity,
  protectPdfBuffer,
  redactPdfBuffer,
  removeWatermarkFromPdf,
  signPdfBuffer,
  unlockPdfBuffer,
} from '../pdfSuiteEngine';
import { extractDocumentLayout, formatExtractedLayout } from '../pdfToTextEngine';
import { generateSamplePdfBytes } from '../samplePdfGenerator';

// Minimal valid 1x1 RGBA PNG buffer for signature / images-to-PDF tests.
const SAMPLE_1X1_PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
);

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('pdfSuiteEngine', () => {
  it('adds formatted page numbers to all pages', async () => {
    const sample = await generateSamplePdfBytes();
    const numbered = await addPageNumbersToPdf(sample, {
      position: 'bottom-center',
      format: 'page-n-of-total',
      startNumber: 1,
      fontSize: 11,
      marginPt: 24,
    });

    const layout = await extractDocumentLayout(toArrayBuffer(numbered));
    expect(layout.totalPages).toBe(2);
    const formatted = formatExtractedLayout(layout, { stripHeadersAndFooters: false });
    expect(formatted.text).toContain('Page 1 of 2');
    expect(formatted.text).toContain('Page 2 of 2');
  });

  it('compresses a PDF and strips metadata when requested', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([600, 800]);
    page.drawText('Report content preserved across lossless compression.', {
      x: 50,
      y: 720,
      size: 14,
      font,
    });
    doc.setTitle('Secret Draft Title');
    doc.setAuthor('Internal Analyst');
    const rawBytes = await doc.save({ useObjectStreams: false });

    const compressed = await compressPdfBuffer(rawBytes, {
      level: 'lossless',
      stripMetadata: true,
    });

    expect(compressed.pageCount).toBe(1);
    const loaded = await PDFDocument.load(compressed.bytes);
    expect(loaded.getTitle() ?? '').toBe('');
    expect(loaded.getAuthor() ?? '').toBe('');
  });

  it('converts PNG images into a multi-page PDF with fit and A4 page sizing', async () => {
    const a4Pdf = await imagesToPdfBuffer(
      [
        { name: 'img-1.png', bytes: SAMPLE_1X1_PNG, mimeType: 'image/png' },
        { name: 'img-2.png', bytes: SAMPLE_1X1_PNG, mimeType: 'image/png' },
      ],
      { pageSize: 'a4', orientation: 'portrait', marginPt: 20 },
    );

    const parsedA4 = await PDFDocument.load(a4Pdf);
    expect(parsedA4.getPageCount()).toBe(2);
    expect(Math.round(parsedA4.getPage(0).getSize().width)).toBe(595);

    const fitPdf = await imagesToPdfBuffer(
      [{ name: 'fit.png', bytes: SAMPLE_1X1_PNG, mimeType: 'image/png' }],
      { pageSize: 'fit', orientation: 'auto', marginPt: 10 },
    );
    const parsedFit = await PDFDocument.load(fitPdf);
    expect(Math.round(parsedFit.getPage(0).getSize().width)).toBe(21);
  });

  it('applies watermarks and strips watermark text and annotations', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([600, 800]);
    p.drawText('Main body contract clause stays intact.', { x: 50, y: 700, size: 12, font });
    // Attach a mock annotation array on the page node to test annotation removal
    p.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.obj({ Subtype: 'Stamp' })]) as PDFArray);
    const baseBytes = await doc.save();

    const watermarked = await applyWatermarkToPdf(baseBytes, {
      text: 'CONFIDENTIAL',
      opacity: 0.3,
      fontSize: 40,
      rotationDeg: 45,
      position: 'center-diagonal',
      colorHex: '#64748b',
    });

    const beforeClean = formatExtractedLayout(await extractDocumentLayout(toArrayBuffer(watermarked)), {
      skipChartsAndFigures: false,
      stripHeadersAndFooters: false,
    });
    expect(beforeClean.text).toContain('CONFIDENTIAL');

    const cleaned = await removeWatermarkFromPdf(watermarked, {
      targetText: 'CONFIDENTIAL',
      removeAnnotations: true,
    });
    expect(cleaned.removedAnnotations).toBeGreaterThanOrEqual(1);
    expect(cleaned.cleanedPages).toBe(1);

    const afterClean = formatExtractedLayout(
      await extractDocumentLayout(toArrayBuffer(cleaned.bytes)),
      { skipChartsAndFigures: false, stripHeadersAndFooters: false },
    );
    expect(afterClean.text).toContain('Main body contract clause stays intact.');
    expect(afterClean.text).not.toContain('CONFIDENTIAL');
  });

  it('stamps a PNG signature and signer footer onto a PDF page', async () => {
    const sample = await generateSamplePdfBytes();
    const signed = await signPdfBuffer(sample, {
      pageNumber: 2,
      signaturePngBytes: SAMPLE_1X1_PNG,
      position: 'bottom-right',
      widthPt: 140,
      signerName: 'Jane Doe',
      includeDate: true,
    });

    const layout = await extractDocumentLayout(toArrayBuffer(signed));
    const page2Text = formatExtractedLayout(layout, {
      pageRange: '2',
      stripHeadersAndFooters: false,
      skipChartsAndFigures: false,
    }).text;
    expect(page2Text).toContain('Signed by Jane Doe');
  });

  it('encrypts a PDF in lock-cover mode, rejects wrong passwords, and restores original pages on unlock', async () => {
    const sample = await generateSamplePdfBytes();
    const locked = await protectPdfBuffer(sample, {
      userPassword: 'top-secret-password',
      allowPrinting: true,
      allowCopying: false,
      scrubMetadata: true,
      mode: 'lock-cover',
    });

    const security = await inspectPdfSecurity(locked);
    expect(security.isPdfTextLocked).toBe(true);
    expect((await PDFDocument.load(locked)).getPageCount()).toBe(1);

    await expect(unlockPdfBuffer(locked, 'wrong-password')).rejects.toThrow(
      /Invalid password/i,
    );

    const unlocked = await unlockPdfBuffer(locked, 'top-secret-password');
    expect((await PDFDocument.load(unlocked)).getPageCount()).toBe(2);
  });

  it('locates sensitive search terms, draws redactions, and scrubs metadata', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([600, 800]);
    page.drawText('Client Account SecretToken-9942 approved.', {
      x: 50,
      y: 700,
      size: 12,
      font,
    });
    doc.setTitle('Sensitive Contract');
    doc.setAuthor('Alice');
    const raw = await doc.save();

    const redacted = await redactPdfBuffer(raw, {
      searchTerms: ['SecretToken-9942'],
      manualBoxes: [{ pageNumber: 1, xPt: 40, yPt: 40, widthPt: 100, heightPt: 20 }],
      scrubMetadata: true,
    });

    expect(redacted.redactedCount).toBeGreaterThanOrEqual(2);
    expect(redacted.affectedPages).toEqual([1]);
    const loaded = await PDFDocument.load(redacted.bytes);
    expect(loaded.getTitle() ?? '').toBe('');
    expect(loaded.getAuthor() ?? '').toBe('');
  });

  it('places signature at custom page coordinates when customXRatio and customYRatio are provided', async () => {
    const sample = await generateSamplePdfBytes();
    const signedTopLeft = await signPdfBuffer(sample, {
      pageNumber: 1,
      signaturePngBytes: SAMPLE_1X1_PNG,
      position: 'bottom-right',
      widthPt: 140,
      signerName: 'Custom Pos Signer',
      includeDate: false,
      customXRatio: 0.25,
      customYRatio: 0.35,
    });

    const signedBottomRight = await signPdfBuffer(sample, {
      pageNumber: 1,
      signaturePngBytes: SAMPLE_1X1_PNG,
      position: 'bottom-right',
      widthPt: 140,
      signerName: 'Custom Pos Signer',
      includeDate: false,
      customXRatio: 0.75,
      customYRatio: 0.75,
    });

    const layoutTL = await extractDocumentLayout(toArrayBuffer(signedTopLeft));
    const layoutBR = await extractDocumentLayout(toArrayBuffer(signedBottomRight));

    const itemTL = layoutTL.pages[0].items.find((it) =>
      it.str.includes('Signed by Custom Pos Signer'),
    );
    const itemBR = layoutBR.pages[0].items.find((it) =>
      it.str.includes('Signed by Custom Pos Signer'),
    );

    expect(itemTL).toBeDefined();
    expect(itemBR).toBeDefined();
    expect(itemTL!.x).toBeLessThan(itemBR!.x - 100);
    expect(itemTL!.yFromTop).toBeLessThan(itemBR!.yFromTop - 100);
  });

  it('edits a PDF with text replacement, added text, highlight, whiteout, and vector stamps', async () => {
    const sample = await generateSamplePdfBytes();
    const edited = await editPdfBuffer(sample, {
      operations: [
        {
          id: 'op-replace',
          pageNumber: 1,
          kind: 'replace-text',
          xPt: 60,
          yFromTopPt: 100,
          widthPt: 220,
          heightPt: 16,
          text: 'Updated Heading Summary',
          fontSizePt: 14,
          isBold: true,
        },
        {
          id: 'op-add',
          pageNumber: 1,
          kind: 'add-text',
          xPt: 72,
          yFromTopPt: 260,
          widthPt: 200,
          heightPt: 20,
          text: 'Inserted Custom Note 2026',
          fontSizePt: 12,
          fontFamily: 'helvetica',
        },
        {
          id: 'op-hl',
          pageNumber: 1,
          kind: 'highlight',
          xPt: 70,
          yFromTopPt: 260,
          widthPt: 180,
          heightPt: 18,
          colorHex: '#fde047',
        },
        {
          id: 'op-wo',
          pageNumber: 1,
          kind: 'whiteout',
          xPt: 40,
          yFromTopPt: 400,
          widthPt: 120,
          heightPt: 20,
        },
        {
          id: 'op-stamp',
          pageNumber: 1,
          kind: 'stamp',
          xPt: 400,
          yFromTopPt: 120,
          widthPt: 112,
          heightPt: 28,
          stampPreset: 'approved',
        },
      ],
    });

    const layout = await extractDocumentLayout(toArrayBuffer(edited));
    const page1Strings = layout.pages[0].items.map((it) => it.str).join(' ');
    expect(page1Strings).toContain('Updated Heading Summary');
    expect(page1Strings).toContain('Inserted Custom Note 2026');
    expect(page1Strings).toContain('APPROVED');
  });

  it('inspects and fills interactive AcroForm fields and optionally flattens them', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    const form = doc.getForm();
    const nameField = form.createTextField('client_name');
    nameField.setText('Initial Value');
    nameField.addToPage(page, { x: 50, y: 700, width: 200, height: 24 });

    const agreedBox = form.createCheckBox('agreed');
    agreedBox.addToPage(page, { x: 50, y: 650, width: 18, height: 18 });

    const rawPdf = await doc.save();

    const fields = await inspectPdfFormFields(rawPdf);
    expect(fields.map((f) => f.name)).toEqual(['client_name', 'agreed']);
    expect(fields[0].value).toBe('Initial Value');
    expect(fields[1].value).toBe(false);

    const editedFlattened = await editPdfBuffer(rawPdf, {
      operations: [],
      formFieldValues: {
        client_name: 'Jane Citizen',
        agreed: true,
      },
      flattenFormFields: true,
    });

    const afterFields = await inspectPdfFormFields(editedFlattened);
    expect(afterFields).toHaveLength(0);
    const layout = await extractDocumentLayout(toArrayBuffer(editedFlattened));
    const page1Text = layout.pages[0].items.map((it) => it.str).join(' ');
    expect(page1Text).toContain('Jane Citizen');
  });
});
