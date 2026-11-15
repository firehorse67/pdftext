import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  buildZipArchive,
  formatPageNumbersToRange,
  getPdfPageCount,
  mergePdfBuffers,
  parsePageRangeGroups,
  rearrangePdfPages,
  rotatePdfPages,
  splitPdfBuffer,
} from '../pdfOrganizeEngine';
import { extractDocumentLayout, formatExtractedLayout } from '../pdfToTextEngine';
import { generateSamplePdfBytes } from '../samplePdfGenerator';

describe('pdfOrganizeEngine', () => {
  it('merges two PDF buffers preserving total page count', async () => {
    const sample1 = await generateSamplePdfBytes();
    const sample2 = await generateSamplePdfBytes();

    const mergedBytes = await mergePdfBuffers([sample1, sample2]);
    expect(await getPdfPageCount(mergedBytes)).toBe(4);
  });

  it('splits PDFs in extract-single, split-ranges, and every-page modes and bundles a valid ZIP', async () => {
    const sample = await generateSamplePdfBytes();
    const merged4 = await mergePdfBuffers([sample, sample]);

    const extracted = await splitPdfBuffer(merged4, {
      mode: 'extract-single',
      rangeInput: '1, 3-4',
      baseFileName: 'board-pack.pdf',
    });
    expect(extracted).toHaveLength(1);
    expect(extracted[0].fileName).toBe('board-pack-extracted.pdf');
    expect(extracted[0].pageNumbers).toEqual([1, 3, 4]);
    expect(await getPdfPageCount(extracted[0].bytes)).toBe(3);

    const byRanges = await splitPdfBuffer(merged4, {
      mode: 'split-ranges',
      rangeInput: '1-2, 4',
      baseFileName: 'board-pack.pdf',
    });
    expect(byRanges).toHaveLength(2);
    expect(byRanges[0].pageNumbers).toEqual([1, 2]);
    expect(await getPdfPageCount(byRanges[0].bytes)).toBe(2);
    expect(byRanges[1].pageNumbers).toEqual([4]);
    expect(await getPdfPageCount(byRanges[1].bytes)).toBe(1);

    const zipBytes = buildZipArchive(
      byRanges.map((entry) => ({ fileName: entry.fileName, bytes: entry.bytes })),
    );
    // Verify PK local file header signature (PK\x03\x04) and EOCD signature near end (PK\x05\x06)
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);
    const eocdOffset = zipBytes.length - 22;
    expect(zipBytes[eocdOffset]).toBe(0x50);
    expect(zipBytes[eocdOffset + 1]).toBe(0x4b);
    expect(zipBytes[eocdOffset + 2]).toBe(0x05);
    expect(zipBytes[eocdOffset + 3]).toBe(0x06);
    expect(zipBytes.length).toBeGreaterThan(byRanges[0].bytes.length + byRanges[1].bytes.length);

    const everyPage = await splitPdfBuffer(sample, {
      mode: 'every-page',
      baseFileName: 'report.pdf',
    });
    expect(everyPage).toHaveLength(2);
    expect(everyPage.map((p) => p.fileName)).toEqual(['report-page-1.pdf', 'report-page-2.pdf']);
    expect(await getPdfPageCount(everyPage[0].bytes)).toBe(1);
    expect(await getPdfPageCount(everyPage[1].bytes)).toBe(1);
  });

  it('rotates selected pages cumulatively while leaving other pages unchanged', async () => {
    const sample = await generateSamplePdfBytes();
    const rotated = await rotatePdfPages(sample, { 1: 90, 2: 180 });
    const doc1 = await PDFDocument.load(rotated);
    expect(doc1.getPage(0).getRotation().angle).toBe(90);
    expect(doc1.getPage(1).getRotation().angle).toBe(180);

    const rotatedAgain = await rotatePdfPages(rotated, { 1: 90 });
    const doc2 = await PDFDocument.load(rotatedAgain);
    expect(doc2.getPage(0).getRotation().angle).toBe(180);
    expect(doc2.getPage(1).getRotation().angle).toBe(180);
  });

  it('reorders, duplicates, deletes, and rotates pages accurately', async () => {
    const sample = await generateSamplePdfBytes();
    const rearranged = await rearrangePdfPages(sample, [
      { originalPageNumber: 2 },
      { originalPageNumber: 1 },
      { originalPageNumber: 2, rotationDelta: 90 },
    ]);

    expect(await getPdfPageCount(rearranged)).toBe(3);
    const pdfDoc = await PDFDocument.load(rearranged);
    expect(pdfDoc.getPage(0).getRotation().angle).toBe(0);
    expect(pdfDoc.getPage(1).getRotation().angle).toBe(0);
    expect(pdfDoc.getPage(2).getRotation().angle).toBe(90);

    const layout = await extractDocumentLayout(rearranged.slice().buffer as ArrayBuffer);
    const extracted = formatExtractedLayout(layout, {
      includePageMarkers: true,
      stripHeadersAndFooters: false,
    });
    const page1Section = extracted.text.split('--- Page 2 ---')[0];
    const page2Section = extracted.text.split('--- Page 2 ---')[1];
    expect(page1Section).toContain('Recommended Workflow for Wiki & AI Search');
    expect(page2Section).toContain('Executive Summary: Knowledge Archive Migration');
  });

  it('parses and formats page range strings symmetrically', () => {
    expect(parsePageRangeGroups('1-3, 5, 7-8', 10)).toEqual([[1, 2, 3], [5], [7, 8]]);
    expect(formatPageNumbersToRange([8, 1, 3, 2, 7, 5])).toBe('1-3, 5, 7-8');
  });
});
