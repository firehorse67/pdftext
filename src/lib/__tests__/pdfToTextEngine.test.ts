import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  detectRepeatedMidPageBanners,
  extractDocumentLayout,
  formatExtractedLayout,
  splitExtractedTextIntoChunks,
  type ExtractedDocumentLayout,
  type PositionedTextItem,
} from '../pdfToTextEngine';
import { generateSamplePdfBytes } from '../samplePdfGenerator';

function makeItem(
  str: string,
  x: number,
  yFromTop: number,
  options: { width?: number; fontSize?: number; isBold?: boolean; isRotated?: boolean } = {},
): PositionedTextItem {
  const fontSize = options.fontSize ?? 11;
  const height = fontSize;
  return {
    str,
    x,
    yFromTop,
    baselineY: yFromTop + height,
    width: options.width ?? str.length * fontSize * 0.5,
    height,
    fontSize,
    fontName: options.isBold ? 'Helvetica-Bold' : 'Helvetica',
    isBold: options.isBold ?? false,
    isRotated: options.isRotated ?? false,
  };
}

describe('formatExtractedLayout', () => {
  it('reconstructs paragraphs separated by a blank line and de-hyphenates wrapped words', () => {
    const doc: ExtractedDocumentLayout = {
      totalPages: 1,
      pages: [
        {
          pageNumber: 1,
          width: 612,
          height: 792,
          graphicBoxes: [],
          items: [
            makeItem('First paragraph begins with a compre-', 64, 100, { width: 420 }),
            makeItem('hensive overview and uses browser-first', 64, 115, { width: 410 }),
            makeItem('tooling for document archives.', 64, 130, { width: 200 }),
            makeItem('Second paragraph starts after a clear vertical', 64, 160, { width: 420 }),
            makeItem('gap and should have a blank line above it.', 64, 175, { width: 280 }),
          ],
        },
      ],
    };

    const result = formatExtractedLayout(doc);
    expect(result.text).toBe(
      'First paragraph begins with a comprehensive overview and uses browser-first tooling for document archives.\n\n' +
        'Second paragraph starts after a clear vertical gap and should have a blank line above it.',
    );
    expect(result.stats.paragraphCount).toBe(2);
  });

  it('preserves bullet points on separate lines and merges wrapped bullet continuations', () => {
    const doc: ExtractedDocumentLayout = {
      totalPages: 1,
      pages: [
        {
          pageNumber: 1,
          width: 612,
          height: 792,
          graphicBoxes: [],
          items: [
            makeItem('Summary of key actions:', 64, 100, { width: 160 }),
            makeItem('• Capture clean plain text from lengthy', 64, 128, { width: 390 }),
            makeItem('internal documents without line-break artifacts.', 74, 143, { width: 320 }),
            makeItem('• Keep each bullet point on its own line.', 64, 158, { width: 290 }),
            makeItem('A normal paragraph resumes cleanly right after the list.', 64, 186, {
              width: 390,
            }),
          ],
        },
      ],
    };

    const result = formatExtractedLayout(doc);
    expect(result.text).toBe(
      'Summary of key actions:\n\n' +
        '• Capture clean plain text from lengthy internal documents without line-break artifacts.\n' +
        '• Keep each bullet point on its own line.\n\n' +
        'A normal paragraph resumes cleanly right after the list.',
    );
  });

  it('strips repeating headers, footers, page numbers, rotated labels, and chart ticks', () => {
    const doc: ExtractedDocumentLayout = {
      totalPages: 2,
      pages: [
        {
          pageNumber: 1,
          width: 612,
          height: 792,
          graphicBoxes: [
            { kind: 'vector', x: 100, yFromTop: 220, width: 300, height: 120 },
            { kind: 'vector', x: 130, yFromTop: 260, width: 40, height: 80 },
          ],
          items: [
            makeItem('Annual Operations Manual', 64, 30, { fontSize: 9 }),
            makeItem('Main body text remains untouched on page one.', 64, 120, { width: 360 }),
            makeItem('Vertical Axis', 75, 270, { isRotated: true }),
            makeItem('100', 80, 230, { fontSize: 8.5 }),
            makeItem('58%', 136, 248, { fontSize: 8.5 }),
            makeItem('Q1', 140, 352, { fontSize: 9 }),
            makeItem('Q2', 220, 352, { fontSize: 9 }),
            makeItem('Page 1 of 2', 280, 755, { fontSize: 9 }),
          ],
        },
        {
          pageNumber: 2,
          width: 612,
          height: 792,
          graphicBoxes: [],
          items: [
            makeItem('Annual Operations Manual', 64, 30, { fontSize: 9 }),
            makeItem('Main body text continues on page two.', 64, 120, { width: 310 }),
            makeItem('Page 2 of 2', 280, 755, { fontSize: 9 }),
          ],
        },
      ],
    };

    const result = formatExtractedLayout(doc);
    expect(result.text).toBe(
      'Main body text remains untouched on page one.\n\nMain body text continues on page two.',
    );
    expect(result.stats.strippedItemsCount).toBeGreaterThanOrEqual(7);
  });
});

describe('end-to-end sample PDF extraction', () => {
  it('extracts clean paragraphs and bullet lists from the generated 2-page sample PDF while removing chart and header noise', async () => {
    const pdfBytes = await generateSamplePdfBytes();
    const layout = await extractDocumentLayout(pdfBytes.buffer as ArrayBuffer);
    const result = formatExtractedLayout(layout);

    expect(layout.totalPages).toBe(2);
    expect(result.text).toContain('Executive Summary: Knowledge Archive Migration');
    expect(result.text).toContain('organizational memory suffers');
    expect(result.text).toContain('browser-first or plain-text.');
    expect(result.text).toContain(
      '• Automated de-hyphenation restores split words across line boundaries without altering genuine compound terms like browser-first or plain-text.',
    );
    // Cross-page sentence merged seamlessly without page divider
    expect(result.text).toContain('first page remains open without terminal punctuation');

    // Stripped running headers, footers, and chart labels
    expect(result.text).not.toContain('Q4 Strategic Research Report — Internal Briefing');
    expect(result.text).not.toContain('Page 1 of 2');
    expect(result.text).not.toContain('42%');
    expect(result.text).not.toContain('95%');
    expect(result.text).not.toContain('Q1');
    expect(result.text).not.toContain('100');

    // Exact paragraph & bullet separation check
    expect(result.text).toBe(
      'Executive Summary: Knowledge Archive Migration\n\n' +
        'Modern knowledge management relies on clean, searchable text rather than locked binary layouts. When teams archive lengthy policy manuals and technical briefs, organizational memory suffers if hard line breaks and floating chart numbers interrupt the natural reading flow inside plain-text search indexes.\n\n' +
        'Converting documents directly inside the browser ensures that confidential financial memos, board packets, and compliance records never leave your device. By reconstructing paragraphs and preserving structured lists, documents become immediately ready for wiki indexing and AI assistant interrogation.\n\n' +
        'Key Findings from Q4 Processing Benchmarks\n\n' +
        '• Automated de-hyphenation restores split words across line boundaries without altering genuine compound terms like browser-first or plain-text.\n' +
        '• Chart axis ticks and numeric bar labels are filtered away from narrative prose so financial or performance figures do not corrupt surrounding sentences.\n' +
        '• Running headers and page numbers are stripped cleanly across every page.\n\n' +
        'Finally, when a multi-page report splits a sentence right at the bottom margin, smart cross-page continuation detects that the final sentence on the first page remains open without terminal punctuation and seamlessly merges it with the opening lines of the following page to produce one continuous, coherent paragraph.\n\n' +
        'Recommended Workflow for Wiki & AI Search\n\n' +
        'Once extraction completes, review the reconstructed paragraphs in the live editor, copy the clean text into your wiki or knowledge base, or download a portable UTF-8 plain text file for archival storage and prompt workflows.',
    );
  });

  it('orders two-column layouts left column before right column and respects page ranges and page markers', () => {
    const doc: ExtractedDocumentLayout = {
      totalPages: 2,
      pages: [
        {
          pageNumber: 1,
          width: 612,
          height: 792,
          graphicBoxes: [],
          items: [
            makeItem('Two-Column Briefing', 64, 90, { width: 480, fontSize: 16, isBold: true }),
            makeItem('Left column line one explains', 64, 130, { width: 210 }),
            makeItem('Right column line one continues', 330, 130, { width: 210 }),
            makeItem('the first topic completely.', 64, 145, { width: 150 }),
            makeItem('with the second topic.', 330, 145, { width: 130 }),
          ],
        },
        {
          pageNumber: 2,
          width: 612,
          height: 792,
          graphicBoxes: [],
          items: [makeItem('Second page summary.', 64, 100, { width: 150 })],
        },
      ],
    };

    const page1Only = formatExtractedLayout(doc, { pageRange: '1' });
    expect(page1Only.text).toBe(
      'Two-Column Briefing\n\n' +
        'Left column line one explains the first topic completely.\n\n' +
        'Right column line one continues with the second topic.',
    );

    const withMarkers = formatExtractedLayout(doc, { includePageMarkers: true });
    expect(withMarkers.text).toContain('--- Page 1 ---');
    expect(withMarkers.text).toContain('--- Page 2 ---');
  });

  it('keeps indented lowercase mid-sentence table continuations in one paragraph', () => {
    const doc: ExtractedDocumentLayout = {
      totalPages: 1,
      pages: [
        {
          pageNumber: 1,
          width: 612,
          height: 792,
          graphicBoxes: [],
          items: [
            makeItem(
              'Local resident Concern about the link route proposed being flood prone, including to a depth',
              64,
              100,
              { width: 470 },
            ),
            makeItem('greater than a metre.', 180, 116, { width: 120 }),
            makeItem(
              'Local resident Query about what form Little Fryers Street would take under the proposal. The area',
              64,
              146,
              { width: 475 },
            ),
            makeItem('used to exclude vehicles.', 180, 162, { width: 140 }),
          ],
        },
      ],
    };

    const result = formatExtractedLayout(doc);
    expect(result.text).toBe(
      'Local resident Concern about the link route proposed being flood prone, including to a depth greater than a metre.\n\n' +
        'Local resident Query about what form Little Fryers Street would take under the proposal. The area used to exclude vehicles.',
    );
  });

  it('keeps multi-column Financial table rows merged into one paragraph on mixed-font pages with 8pt 3-column text', () => {
    const doc: ExtractedDocumentLayout = {
      totalPages: 1,
      pages: [
        {
          pageNumber: 1,
          width: 595,
          height: 842,
          graphicBoxes: [],
          items: [
            // 10pt 3-column table (narrow ~10-14pt gutters between columns)
            makeItem('Support', 42, 80, { width: 45, fontSize: 10 }),
            makeItem('(Northside)', 42, 92, { width: 52, fontSize: 10 }),
            makeItem('Local resident', 112, 80, { width: 65, fontSize: 10 }),
            makeItem('View of support for the rail trail expressed.', 205, 80, {
              width: 215,
              fontSize: 10,
            }),

            makeItem('Financial', 42, 114, { width: 42, fontSize: 10 }),
            makeItem('Local resident', 112, 114, { width: 65, fontSize: 10 }),
            makeItem(
              'Objection raised regarding use of public money to fund this project when there',
              205,
              114,
              { width: 345, fontSize: 10 },
            ),
            makeItem(
              'are higher priorities, and a perception that the rail trail will be used by a very small',
              205,
              127,
              { width: 342, fontSize: 10 },
            ),
            makeItem('percentage of the population.', 205, 140, { width: 140, fontSize: 10 }),

            // Full-width divider before denser 8pt 3-column newspaper text
            makeItem('Community Press Coverage Summary Across Local Districts', 42, 180, {
              width: 340,
              fontSize: 11,
              isBold: true,
            }),

            // Dense 8pt 3-column newspaper section (more lines than the 10pt table above)
            makeItem('First column reports on local town meeting', 42, 210, {
              width: 148,
              fontSize: 8,
            }),
            makeItem('Second column describes landholder feedback', 208, 210, {
              width: 148,
              fontSize: 8,
            }),
            makeItem('Third column summarizes trail cost debates', 374, 210, {
              width: 148,
              fontSize: 8,
            }),
            makeItem('attendees discussing drainage and bridge links', 42, 220, {
              width: 148,
              fontSize: 8,
            }),
            makeItem('concerning livestock fencing along rural', 208, 220, {
              width: 148,
              fontSize: 8,
            }),
            makeItem('while committee members noted future grants', 374, 220, {
              width: 148,
              fontSize: 8,
            }),
            makeItem('between central settlements and stations.', 42, 230, {
              width: 145,
              fontSize: 8,
            }),
            makeItem('corridor boundaries near Northside.', 208, 230, {
              width: 140,
              fontSize: 8,
            }),
            makeItem('for maintenance across shire boundaries.', 374, 230, {
              width: 142,
              fontSize: 8,
            }),
            makeItem('Further sessions continue across November.', 42, 240, {
              width: 145,
              fontSize: 8,
            }),
            makeItem('Biosecurity gates were also discussed.', 208, 240, {
              width: 142,
              fontSize: 8,
            }),
            makeItem('Further details follow in section four.', 374, 240, {
              width: 140,
              fontSize: 8,
            }),
          ],
        },
      ],
    };

    const result = formatExtractedLayout(doc);
    expect(result.text).toBe(
      'Support (Northside) Local resident View of support for the rail trail expressed.\n\n' +
        'Financial Local resident Objection raised regarding use of public money to fund this project when there are higher priorities, and a perception that the rail trail will be used by a very small percentage of the population.\n\n' +
        'Community Press Coverage Summary Across Local Districts\n\n' +
        'First column reports on local town meeting attendees discussing drainage and bridge links between central settlements and stations. Further sessions continue across November.\n\n' +
        'Second column describes landholder feedback concerning livestock fencing along rural corridor boundaries near Northside. Biosecurity gates were also discussed.\n\n' +
        'Third column summarizes trail cost debates while committee members noted future grants for maintenance across shire boundaries. Further details follow in section four.',
    );
  });

  it('reconstructs wrapped left-column and vertically centered table cells inside vector borders', () => {
    const doc: ExtractedDocumentLayout = {
      totalPages: 1,
      pages: [
        {
          pageNumber: 1,
          width: 595,
          height: 842,
          graphicBoxes: [
            { kind: 'vector', x: 38, yFromTop: 76, width: 520, height: 74 },
            { kind: 'vector', x: 38, yFromTop: 150, width: 520, height: 60 },
          ],
          items: [
            // Row 1: multi-line Who cell including short trailing "friend)" inside vector border
            makeItem('Agricultural', 42, 80, { width: 56, fontSize: 10 }),
            makeItem('Local resident', 112, 80, { width: 65, fontSize: 10 }),
            makeItem('Concern raised about farmers spraying crops along adjacent', 205, 80, {
              width: 335,
              fontSize: 10,
            }),
            makeItem('(on behalf of a', 112, 92, { width: 62, fontSize: 10 }),
            makeItem('land near the trail during peak seasonal periods.', 205, 92, {
              width: 240,
              fontSize: 10,
            }),
            makeItem('friend)', 112, 104, { width: 30, fontSize: 10 }),

            // Row 2: vertically centered "Project / staging" cell in Topic column
            makeItem('Local resident', 112, 156, { width: 65, fontSize: 10 }),
            makeItem('View expressed that construction of the trail be staged and', 205, 156, {
              width: 330,
              fontSize: 10,
            }),
            makeItem('Project', 42, 166, { width: 36, fontSize: 10 }),
            makeItem('priorities focus on the primary surface before any', 205, 168, {
              width: 310,
              fontSize: 10,
            }),
            makeItem('staging', 42, 178, { width: 35, fontSize: 10 }),
            makeItem('additional facilities are added later.', 205, 180, {
              width: 185,
              fontSize: 10,
            }),
          ],
        },
      ],
    };

    const result = formatExtractedLayout(doc);
    expect(result.text).toBe(
      'Agricultural Local resident (on behalf of a friend) Concern raised about farmers spraying crops along adjacent land near the trail during peak seasonal periods.\n\n' +
        'Project staging Local resident View expressed that construction of the trail be staged and priorities focus on the primary surface before any additional facilities are added later.',
    );
  });

  it('formats headings, bullets, and multi-column tables as Wiki Markdown when outputFormat is md', () => {
    const doc: ExtractedDocumentLayout = {
      totalPages: 1,
      pages: [
        {
          pageNumber: 1,
          width: 595,
          height: 842,
          graphicBoxes: [{ kind: 'vector', x: 38, yFromTop: 150, width: 520, height: 110 }],
          items: [
            makeItem('Consultation Findings', 42, 70, { width: 190, fontSize: 16, isBold: true }),
            makeItem('• Improve trail surface drainage.', 42, 102, { width: 220 }),
            makeItem('• Construct bridge link near station.', 42, 118, { width: 240 }),
            makeItem('Topic', 42, 158, { width: 32, fontSize: 10, isBold: true }),
            makeItem('Who', 112, 158, { width: 28, fontSize: 10, isBold: true }),
            makeItem('Comment', 205, 158, { width: 65, fontSize: 10, isBold: true }),
            makeItem('Drainage', 42, 180, { width: 45, fontSize: 10 }),
            makeItem('Local resident', 112, 180, { width: 65, fontSize: 10 }),
            makeItem('Culvert works requested near', 205, 180, { width: 170, fontSize: 10 }),
            makeItem('McNabb Road.', 205, 194, { width: 90, fontSize: 10 }),
          ],
        },
      ],
    };

    const md = formatExtractedLayout(doc, { outputFormat: 'md' });
    expect(md.text).toBe(
      '## Consultation Findings\n\n' +
        '- Improve trail surface drainage.\n' +
        '- Construct bridge link near station.\n\n' +
        '| Topic | Who | Comment |\n' +
        '| --- | --- | --- |\n' +
        '| Drainage | Local resident | Culvert works requested near McNabb Road. |',
    );
  });

  it('strips repeated mid-page sub-report banners and custom boilerplate phrases while keeping recurring cells', () => {
    const makeConsultationPage = (pageNumber: number, bodyText: string) => ({
      pageNumber,
      width: 595,
      height: 842,
      graphicBoxes: [],
      items: [
        makeItem('Consultation Summary Report 13 Regional Greenway Trail:', 42, 280, {
          width: 380,
          fontSize: 10,
          isBold: true,
        }),
        makeItem('Watermark Boilerplate Line', 42, 305, { width: 180, fontSize: 10 }),
        makeItem(bodyText, 42, 340, { width: 420, fontSize: 11 }),
        makeItem('Local resident', 42, 370, { width: 70, fontSize: 10 }),
        makeItem('Local resident', 42, 400, { width: 70, fontSize: 10 }),
      ],
    });

    const doc: ExtractedDocumentLayout = {
      totalPages: 3,
      pages: [
        makeConsultationPage(1, 'Page one discusses trail grading along the southern slope.'),
        makeConsultationPage(2, 'Page two evaluates pedestrian crossings across the reserve.'),
        makeConsultationPage(3, 'Page three summarizes community workshop feedback.'),
      ],
    };

    const detected = detectRepeatedMidPageBanners(doc);
    expect(detected).toContain('Consultation Summary Report 13 Regional Greenway Trail:');

    const cleaned = formatExtractedLayout(doc, {
      stripRepeatedBanners: true,
      customStripPhrases: 'Watermark Boilerplate',
    });
    expect(cleaned.text).not.toContain('Consultation Summary Report 13 Regional Greenway Trail:');
    expect(cleaned.text).not.toContain('Watermark Boilerplate Line');
    expect(cleaned.text).toContain('Local resident');
    expect(cleaned.text).toContain('Page three summarizes community workshop feedback.');
  });

  it('splits extracted text into AI/Wiki chunks by section headings and token limits', () => {
    const longPara = 'Community consultation feedback continues across multiple paragraphs. '
      .repeat(22)
      .trim();
    const sampleDoc =
      '## 1. Executive Summary\n\n' +
      longPara +
      '\n\n## 2. Financial Overview\n\n' +
      longPara +
      '\n\n## 3. Appendices\n\nShort closing appendix note.';

    const chunks = splitExtractedTextIntoChunks(sampleDoc, {
      mode: 'headings',
      maxTokensPerChunk: 500,
      baseFileName: 'october-agenda.pdf',
      outputFormat: 'md',
    });

    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks[0].fileName).toBe('october-agenda-chunk-01-1-executive-summary.md');
    expect(chunks[1].title).toBe('2. Financial Overview');
    expect(chunks[2].content).toContain('Short closing appendix note.');
  });

  it('extracts CJK text set in a non-embedded font with a predefined CMap', async () => {
    // Japanese text in HeiseiMin-W3 with the UniJIS-UCS2-H CMap: pdf.js can only decode it with
    // the Adobe cMap files (served under /pdfjs/cmaps/ in the app).
    const bytes = new Uint8Array(
      readFileSync(new URL('./fixtures/cjk-predefined-cmap.pdf', import.meta.url)),
    );
    const layout = await extractDocumentLayout(bytes.slice().buffer as ArrayBuffer);
    expect(layout.pages[0].items.map((item) => item.str).join('')).toBe('日本語テキスト');
  });
});
