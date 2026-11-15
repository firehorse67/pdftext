import { readFileSync } from 'node:fs';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
} from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  addPageNumbersToPdf,
  applyWatermarkToPdf,
  compressPdfBuffer,
  editPdfBuffer,
  extractPdfNotes,
  findUnsupportedPdfPasswordChars,
  inspectDigitalSignatures,
  formatPdfNotesDigest,
  imagesToPdfBuffer,
  inspectPdfFormFields,
  inspectPdfSecurity,
  protectPdfBuffer,
  redactPdfBuffer,
  removeWatermarkFromPdf,
  savePdfWithNotes,
  signPdfBuffer,
  unlockPdfBuffer,
} from '../pdfSuiteEngine';
import { extractDocumentLayout, formatExtractedLayout } from '../pdfToTextEngine';
import { pdfjsLib } from '../pdfWorker';
import { generateSamplePdfBytes } from '../samplePdfGenerator';

// Minimal valid 1x1 RGBA PNG buffer for signature / images-to-PDF tests.
const SAMPLE_1X1_PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

// Third-party fixtures encrypted by qpdf (independent of this codebase) with object streams:
//   qpdf --object-streams=generate --allow-weak-crypto --encrypt user1 owner1 40 -- src.pdf rc4-40-objstm.pdf
//   qpdf --object-streams=generate --allow-weak-crypto --encrypt user1 owner1 128 --use-aes=n -- src.pdf rc4-128-objstm.pdf
//   qpdf --object-streams=generate --encrypt user1 owner1 128 --use-aes=y -- src.pdf aes-128-objstm.pdf
//   qpdf --object-streams=generate --encrypt user1 owner1 256 -- src.pdf aes-256-objstm.pdf
//   qpdf --object-streams=generate --allow-weak-crypto --encrypt user1 owner1 256 --force-R5 -- src.pdf aes-256-r5-objstm.pdf
// src.pdf is the sample PDF titled "Encrypted Fixture" with one bookmark ("Chapter One").
function loadFixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
}

async function readEncryptP(bytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const encrypt = doc.context.lookup(doc.context.trailerInfo.Encrypt, PDFDict);
  return encrypt.lookup(PDFName.of('P'), PDFNumber).asNumber();
}

function firstBookmarkTitle(doc: PDFDocument): string {
  const outlines = doc.catalog.lookup(PDFName.of('Outlines'), PDFDict);
  const title = outlines.lookup(PDFName.of('First'), PDFDict).lookup(PDFName.of('Title'));
  return title instanceof PDFString || title instanceof PDFHexString ? title.decodeText() : '';
}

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
    p.node.set(
      PDFName.of('Annots'),
      doc.context.obj([doc.context.obj({ Subtype: 'Stamp' })]) as PDFArray,
    );
    const baseBytes = await doc.save();

    const watermarked = await applyWatermarkToPdf(baseBytes, {
      text: 'CONFIDENTIAL',
      opacity: 0.3,
      fontSize: 40,
      rotationDeg: 45,
      position: 'center-diagonal',
      colorHex: '#64748b',
    });

    const beforeClean = formatExtractedLayout(
      await extractDocumentLayout(toArrayBuffer(watermarked)),
      {
        skipChartsAndFigures: false,
        stripHeadersAndFooters: false,
      },
    );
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

  it('encrypts a PDF with standard /Encrypt security, verifies with pdfjs-dist, rejects wrong passwords, and restores pages on unlock', async () => {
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
    expect(security.isEncryptedOrRestricted).toBe(true);
    expect(security.allowPrinting).toBe(true);
    expect(security.allowCopying).toBe(false);

    // Standard pdf-lib load without ignoreEncryption throws EncryptedPDFError
    await expect(PDFDocument.load(locked)).rejects.toThrow(/encrypted/i);

    // Independent verification via PDF.js standard security handler
    await expect(pdfjsLib.getDocument({ data: locked.slice() }).promise).rejects.toThrow(
      /password/i,
    );
    const pdfJsDoc = await pdfjsLib.getDocument({
      data: locked.slice(),
      password: 'top-secret-password',
    }).promise;
    expect(pdfJsDoc.numPages).toBe(2);
    const page1 = await pdfJsDoc.getPage(1);
    const page1Content = await page1.getTextContent();
    const page1Str = page1Content.items.map((item) => ('str' in item ? item.str : '')).join(' ');
    expect(page1Str.length).toBeGreaterThan(10);

    await expect(unlockPdfBuffer(locked, 'wrong-password')).rejects.toThrow(/Invalid password/i);

    const unlocked = await unlockPdfBuffer(locked, 'top-secret-password');
    const unlockedDoc = await PDFDocument.load(unlocked);
    expect(unlockedDoc.isEncrypted).toBe(false);
    expect(unlockedDoc.getPageCount()).toBe(2);
    const unlockedLayout = await extractDocumentLayout(toArrayBuffer(unlocked));
    expect(unlockedLayout.pages[0].items.length).toBeGreaterThan(0);
  });

  it.each([
    'rc4-40-objstm.pdf',
    'rc4-128-objstm.pdf',
    'aes-128-objstm.pdf',
    'aes-256-objstm.pdf',
    'aes-256-r5-objstm.pdf',
  ])(
    'unlocks third-party %s (object streams) with user or owner password, keeping document structure',
    async (fixture) => {
      const encrypted = loadFixture(fixture);
      expect((await inspectPdfSecurity(encrypted)).isPdfTextLocked).toBe(true);
      await expect(unlockPdfBuffer(encrypted, 'nope')).rejects.toThrow(/Invalid password/i);

      for (const password of ['user1', 'owner1']) {
        const unlocked = await unlockPdfBuffer(encrypted, password);
        const doc = await PDFDocument.load(unlocked);
        expect(doc.isEncrypted).toBe(false);
        expect(doc.getPageCount()).toBe(2);
        expect(doc.getTitle()).toBe('Encrypted Fixture');
        expect(firstBookmarkTitle(doc)).toBe('Chapter One');
        const layout = await extractDocumentLayout(toArrayBuffer(unlocked));
        expect(layout.pages[0].items.length).toBeGreaterThan(0);
      }
    },
  );

  it('AES-256 (default): opens in PDF.js with a Unicode password, enforces permissions, and unlocks with either password', async () => {
    const sample = await generateSamplePdfBytes();
    const locked = await protectPdfBuffer(sample, {
      userPassword: 'пароль-密码-🔒',
      ownerPassword: 'boss-pass',
      allowPrinting: true,
      allowCopying: false,
      scrubMetadata: false,
      mode: 'lock-cover',
    });
    const security = await inspectPdfSecurity(locked);
    expect(security.encryptionLabel).toBe('AES-256');
    expect(security.isPdfTextLocked).toBe(true);
    const P = await readEncryptP(locked);
    expect(P & 4).toBe(4);
    expect(P & 16).toBe(0);
    expect(P & 512).toBe(512);

    await expect(pdfjsLib.getDocument({ data: locked.slice() }).promise).rejects.toThrow(
      /password/i,
    );
    const pdfJsDoc = await pdfjsLib.getDocument({
      data: locked.slice(),
      password: 'пароль-密码-🔒',
    }).promise;
    const text = await (await pdfJsDoc.getPage(1)).getTextContent();
    expect(text.items.length).toBeGreaterThan(0);

    await expect(unlockPdfBuffer(locked, 'wrong')).rejects.toThrow(/Invalid password/i);
    for (const password of ['пароль-密码-🔒', 'boss-pass']) {
      expect((await PDFDocument.load(await unlockPdfBuffer(locked, password))).getPageCount()).toBe(
        2,
      );
    }
  });

  it('protects the whole document (bookmarks, title) and refuses already-encrypted input', async () => {
    const source = await unlockPdfBuffer(loadFixture('aes-256-objstm.pdf'), 'user1');
    await expect(
      protectPdfBuffer(loadFixture('aes-256-objstm.pdf'), {
        userPassword: 'x',
        allowPrinting: true,
        allowCopying: true,
        scrubMetadata: false,
      }),
    ).rejects.toThrow(/already encrypted/i);

    for (const encryption of ['aes-256', 'rc4-128'] as const) {
      const locked = await protectPdfBuffer(source, {
        userPassword: 'round-trip',
        allowPrinting: true,
        allowCopying: true,
        scrubMetadata: false,
        encryption,
      });
      const doc = await PDFDocument.load(await unlockPdfBuffer(locked, 'round-trip'));
      expect(doc.getTitle()).toBe('Encrypted Fixture');
      expect(firstBookmarkTitle(doc)).toBe('Chapter One');
    }

    const scrubbed = await protectPdfBuffer(source, {
      userPassword: 'round-trip',
      allowPrinting: true,
      allowCopying: true,
      scrubMetadata: true,
    });
    const scrubbedDoc = await PDFDocument.load(await unlockPdfBuffer(scrubbed, 'round-trip'));
    expect(scrubbedDoc.getTitle() ?? '').toBe('');
    expect(scrubbedDoc.catalog.get(PDFName.of('Metadata'))).toBeUndefined();
  });

  it('RC4: keeps print/copy restrictions meaningful and accessibility extraction on', async () => {
    const sample = await generateSamplePdfBytes();
    const locked = await protectPdfBuffer(sample, {
      userPassword: 'open-me',
      allowPrinting: false,
      allowCopying: false,
      scrubMetadata: false,
      mode: 'lock-cover',
      encryption: 'rc4-128',
    });
    const P = await readEncryptP(locked);
    expect(P & 4).toBe(0); // print
    expect(P & 16).toBe(0); // copy
    expect(P & 512).toBe(512); // extract for accessibility

    // Without an owner password a random one is used, so the open password is not an owner password.
    const lockedAgain = await protectPdfBuffer(sample, {
      userPassword: 'open-me',
      allowPrinting: false,
      allowCopying: false,
      scrubMetadata: false,
      mode: 'lock-cover',
      encryption: 'rc4-128',
    });
    const ownerValue = async (bytes: Uint8Array) => {
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const encrypt = doc.context.lookup(doc.context.trailerInfo.Encrypt, PDFDict);
      return encrypt.get(PDFName.of('O'))?.toString();
    };
    expect(await ownerValue(locked)).not.toBe(await ownerValue(lockedAgain));

    const withOwner = await protectPdfBuffer(sample, {
      userPassword: 'open-me',
      ownerPassword: 'boss-pass',
      allowPrinting: false,
      allowCopying: false,
      scrubMetadata: false,
      mode: 'lock-cover',
      encryption: 'rc4-128',
    });
    for (const password of ['open-me', 'boss-pass']) {
      expect(
        (await PDFDocument.load(await unlockPdfBuffer(withOwner, password))).getPageCount(),
      ).toBe(2);
    }
  });

  it('RC4: encodes accented passwords as Latin-1 so PDF.js accepts them, and rejects unsupported characters', async () => {
    const sample = await generateSamplePdfBytes();
    const locked = await protectPdfBuffer(sample, {
      userPassword: 'café-über',
      allowPrinting: true,
      allowCopying: true,
      scrubMetadata: false,
      mode: 'lock-cover',
      encryption: 'rc4-128',
    });
    const pdfJsDoc = await pdfjsLib.getDocument({ data: locked.slice(), password: 'café-über' })
      .promise;
    expect(pdfJsDoc.numPages).toBe(2);
    expect(
      (await PDFDocument.load(await unlockPdfBuffer(locked, 'café-über'))).getPageCount(),
    ).toBe(2);

    expect(findUnsupportedPdfPasswordChars('café')).toEqual([]);
    expect(findUnsupportedPdfPasswordChars('密码€')).toEqual(['密', '码', '€']);
    await expect(
      protectPdfBuffer(sample, {
        userPassword: 'pass密码',
        allowPrinting: true,
        allowCopying: true,
        scrubMetadata: false,
        encryption: 'rc4-128',
      }),
    ).rejects.toThrow(/characters/i);
  });

  it('unlocks a legacy PDFTextLockV1 file and re-protects it with standard AES-256', async () => {
    // Made by the original PDFtext Protect tool (password "legacy-pass").
    const legacy = loadFixture('legacy-pdftextlock-v1.pdf');
    const security = await inspectPdfSecurity(legacy);
    expect(security.isLegacyEnvelope).toBe(true);
    expect(security.isPdfTextLocked).toBe(true);
    await expect(unlockPdfBuffer(legacy, 'wrong')).rejects.toThrow(/Invalid password/i);

    const unlocked = await unlockPdfBuffer(legacy, 'legacy-pass');
    expect((await PDFDocument.load(unlocked)).getPageCount()).toBe(2);

    const upgraded = await protectPdfBuffer(unlocked, {
      userPassword: 'legacy-pass',
      allowPrinting: true,
      allowCopying: false,
      scrubMetadata: false,
    });
    const upgradedSecurity = await inspectPdfSecurity(upgraded);
    expect(upgradedSecurity.encryptionLabel).toBe('AES-256');
    expect(upgradedSecurity.isLegacyEnvelope).toBeFalsy();
    const pdfJsDoc = await pdfjsLib.getDocument({ data: upgraded.slice(), password: 'legacy-pass' })
      .promise;
    expect(pdfJsDoc.numPages).toBe(2);
  });

  it('detects digitally signed and certified PDFs', async () => {
    const plain = await generateSamplePdfBytes();
    expect(await inspectDigitalSignatures(plain)).toEqual({
      signatureCount: 0,
      isCertified: false,
    });

    const doc = await PDFDocument.load(plain);
    const ctx = doc.context;
    const sigValue = ctx.register(
      ctx.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached' }),
    );
    // A signed field nested under a parent that carries /FT, plus an unsigned one.
    const signedKid = ctx.register(ctx.obj({ T: PDFString.of('kid'), V: sigValue }));
    const parent = ctx.register(
      ctx.obj({ FT: 'Sig', T: PDFString.of('parent'), Kids: [signedKid] }),
    );
    const unsigned = ctx.register(ctx.obj({ FT: 'Sig', T: PDFString.of('empty') }));
    doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [parent, unsigned], SigFlags: 3 }));
    expect(await inspectDigitalSignatures(await doc.save())).toEqual({
      signatureCount: 1,
      isCertified: false,
    });

    doc.catalog.set(PDFName.of('Perms'), ctx.obj({ DocMDP: sigValue }));
    expect(await inspectDigitalSignatures(await doc.save())).toEqual({
      signatureCount: 1,
      isCertified: true,
    });

    expect(await inspectDigitalSignatures(new Uint8Array([1, 2, 3]))).toEqual({
      signatureCount: 0,
      isCertified: false,
    });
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

    const itemTL = layoutTL.pages[0].items.find((item) =>
      item.str.includes('Signed by Custom Pos Signer'),
    );
    const itemBR = layoutBR.pages[0].items.find((item) =>
      item.str.includes('Signed by Custom Pos Signer'),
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
    const page1Strings = layout.pages[0].items.map((item) => item.str).join(' ');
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
    const page1Text = layout.pages[0].items.map((item) => item.str).join(' ');
    expect(page1Text).toContain('Jane Citizen');
  });

  it('writes portable /Subtype /Text sticky notes across pages, extracts them back, and formats digest', async () => {
    const sampleBytes = await generateSamplePdfBytes();
    const saved = await savePdfWithNotes(sampleBytes, {
      notes: [
        {
          id: 'n1',
          pageNumber: 1,
          xPt: 120,
          yFromTopPt: 180,
          author: 'Reviewer A',
          title: 'Verify budget table',
          contents: 'Check Q3 total against appendix.',
          colorHex: '#aaff7f',
          createdAt: '2026-11-15T10:00:00.000Z',
        },
        {
          id: 'n2',
          pageNumber: 2,
          xPt: 260,
          yFromTopPt: 340,
          author: 'Reviewer B',
          title: 'Sign-off needed',
          contents: 'Confirm legal clause wording before release.',
          colorHex: '#fef08a',
          createdAt: '2026-11-15T10:05:00.000Z',
        },
      ],
      replaceExistingNotes: true,
      burnVisiblePinBadges: true,
    });

    const reloaded = await PDFDocument.load(saved);
    const p1Annots = reloaded.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
    const p2Annots = reloaded.getPage(1).node.lookup(PDFName.of('Annots'), PDFArray);
    expect(p1Annots?.size()).toBeGreaterThanOrEqual(2);
    expect(p2Annots?.size()).toBeGreaterThanOrEqual(2);

    const p1FirstAnnot = reloaded.context.lookup(p1Annots!.get(0), PDFDict);
    expect(p1FirstAnnot.get(PDFName.of('Subtype'))).toEqual(PDFName.of('Text'));
    expect(p1FirstAnnot.get(PDFName.of('AP'))).toBeDefined();
    expect(p1FirstAnnot.get(PDFName.of('Popup'))).toBeDefined();

    const extracted = await extractPdfNotes(saved);
    expect(extracted).toHaveLength(2);
    expect(extracted[0]).toMatchObject({
      pageNumber: 1,
      author: 'Reviewer A',
      title: 'Verify budget table',
      contents: 'Check Q3 total against appendix.',
      colorHex: '#aaff7f',
      isExistingPdfAnnot: true,
    });
    expect(extracted[0].createdAt).toContain('2026-11-15');
    expect(extracted[0].xPt).toBeCloseTo(120, 0);
    expect(extracted[0].yFromTopPt).toBeCloseTo(180, 0);

    expect(extracted[1]).toMatchObject({
      pageNumber: 2,
      author: 'Reviewer B',
      title: 'Sign-off needed',
      contents: 'Confirm legal clause wording before release.',
      colorHex: '#fef08a',
      isExistingPdfAnnot: true,
    });
    expect(extracted[1].xPt).toBeCloseTo(260, 0);
    expect(extracted[1].yFromTopPt).toBeCloseTo(340, 0);

    const mdDigest = formatPdfNotesDigest('report.pdf', extracted, 'md');
    expect(mdDigest).toContain('# PDF Notes — report.pdf');
    expect(mdDigest).toContain('*Reviewer A • 2026-11-15*');
    expect(mdDigest).toContain('## Page 1');
    expect(mdDigest).toContain('Verify budget table');
    expect(mdDigest).toContain('Check Q3 total against appendix.');
    expect(mdDigest).toContain('## Page 2');

    const txtDigest = formatPdfNotesDigest('report.pdf', extracted, 'txt');
    expect(txtDigest).toContain('PDF NOTES — report.pdf');
    expect(txtDigest).toContain('--- Page 2 ---');
    expect(txtDigest).toContain('Confirm legal clause wording before release.');
  });
});
