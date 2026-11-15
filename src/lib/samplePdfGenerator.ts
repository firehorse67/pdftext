import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';

/**
 * Generates an in-memory 2-page sample PDF containing realistic prose paragraphs,
 * hyphenated line wraps, a section heading, multi-line bullet points, running headers,
 * page numbers, an embedded bar chart with axis numbers/labels, and a paragraph split
 * across the page break.
 */
export async function generateSamplePdfBytes(): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 612;
  const pageHeight = 792;
  const marginX = 64;

  // --- Page 1 ---
  const page1 = pdfDoc.addPage([pageWidth, pageHeight]);

  const drawHeaderFooter = (page: typeof page1, pageNum: number, totalPages: number) => {
    page.drawText('Q4 Strategic Research Report — Internal Briefing', {
      x: marginX,
      y: pageHeight - 36,
      size: 9,
      font: fontRegular,
      color: rgb(0.45, 0.5, 0.56),
    });
    page.drawText(`Page ${pageNum} of ${totalPages}`, {
      x: pageWidth / 2 - 22,
      y: 28,
      size: 9,
      font: fontRegular,
      color: rgb(0.45, 0.5, 0.56),
    });
  };

  drawHeaderFooter(page1, 1, 2);

  let y = pageHeight - 82;
  const drawLine = (
    page: typeof page1,
    text: string,
    x: number,
    yPos: number,
    size = 11,
    bold = false,
  ) => {
    page.drawText(text, {
      x,
      y: yPos,
      size,
      font: bold ? fontBold : fontRegular,
      color: rgb(0.1, 0.14, 0.2),
    });
  };

  drawLine(page1, 'Executive Summary: Knowledge Archive Migration', marginX, y, 16, true);
  y -= 28;

  // Paragraph 1 (with hyphenated line wrap & hard breaks)
  const p1Lines = [
    'Modern knowledge management relies on clean, searchable text rather than locked',
    'binary layouts. When teams archive lengthy policy manuals and technical briefs, organi-',
    'zational memory suffers if hard line breaks and floating chart numbers interrupt',
    'the natural reading flow inside plain-text search indexes.',
  ];
  for (const line of p1Lines) {
    drawLine(page1, line, marginX, y, 11);
    y -= 15;
  }

  y -= 12; // Paragraph gap

  // Paragraph 2
  const p2Lines = [
    'Converting documents directly inside the browser ensures that confidential',
    'financial memos, board packets, and compliance records never leave your device.',
    'By reconstructing paragraphs and preserving structured lists, documents become',
    'immediately ready for wiki indexing and AI assistant interrogation.',
  ];
  for (const line of p2Lines) {
    drawLine(page1, line, marginX, y, 11);
    y -= 15;
  }

  y -= 18;
  drawLine(page1, 'Key Findings from Q4 Processing Benchmarks', marginX, y, 13.5, true);
  y -= 22;

  // Bulleted list with wrapped continuation lines
  const bullets = [
    '• Automated de-hyphenation restores split words across line boundaries without',
    '  altering genuine compound terms like browser-first or plain-text.',
    '• Chart axis ticks and numeric bar labels are filtered away from narrative prose',
    '  so financial or performance figures do not corrupt surrounding sentences.',
    '• Running headers and page numbers are stripped cleanly across every page.',
  ];
  for (let i = 0; i < bullets.length; i++) {
    const line = bullets[i];
    const isContinuation = !line.startsWith('•');
    drawLine(page1, line, isContinuation ? marginX + 10 : marginX, y, 11);
    y -= 15;
  }

  y -= 20;

  // Embedded Bar Chart (vector rectangles + axis ticks + bar labels)
  const chartX = marginX + 35;
  const chartY = y - 140;
  const chartW = 360;
  const chartH = 120;

  // Chart frame & axes
  page1.drawRectangle({
    x: chartX,
    y: chartY,
    width: chartW,
    height: chartH,
    borderColor: rgb(0.75, 0.8, 0.86),
    borderWidth: 1,
    color: rgb(0.97, 0.98, 1),
  });

  // Y-axis ticks
  const yTicks = [
    { label: '100', offset: 105 },
    { label: '75', offset: 78 },
    { label: '50', offset: 51 },
    { label: '25', offset: 24 },
    { label: '0', offset: 2 },
  ];
  for (const tick of yTicks) {
    drawLine(page1, tick.label, chartX - 24, chartY + tick.offset, 8.5);
  }

  // Bars + labels inside chart
  const bars = [
    { label: 'Q1', val: '42%', h: 46, x: chartX + 35 },
    { label: 'Q2', val: '64%', h: 70, x: chartX + 115 },
    { label: 'Q3', val: '81%', h: 88, x: chartX + 195 },
    { label: 'Q4', val: '95%', h: 103, x: chartX + 275 },
  ];
  for (const bar of bars) {
    page1.drawRectangle({
      x: bar.x,
      y: chartY + 4,
      width: 40,
      height: bar.h,
      color: rgb(0.15, 0.45, 0.85),
    });
    drawLine(page1, bar.val, bar.x + 8, chartY + bar.h + 8, 8.5, true);
    drawLine(page1, bar.label, bar.x + 12, chartY - 14, 9);
  }

  y = chartY - 40;

  // Paragraph starting near bottom of Page 1 and continuing onto Page 2
  const crossPageStart = [
    'Finally, when a multi-page report splits a sentence right at the bottom margin,',
    'smart cross-page continuation detects that the final sentence on the first page',
  ];
  for (const line of crossPageStart) {
    drawLine(page1, line, marginX, y, 11);
    y -= 15;
  }

  // --- Page 2 ---
  const page2 = pdfDoc.addPage([pageWidth, pageHeight]);
  drawHeaderFooter(page2, 2, 2);

  let y2 = pageHeight - 82;
  const crossPageEnd = [
    'remains open without terminal punctuation and seamlessly merges it with the',
    'opening lines of the following page to produce one continuous, coherent paragraph.',
  ];
  for (const line of crossPageEnd) {
    drawLine(page2, line, marginX, y2, 11);
    y2 -= 15;
  }

  y2 -= 14;
  drawLine(page2, 'Recommended Workflow for Wiki & AI Search', marginX, y2, 13.5, true);
  y2 -= 22;

  const finalPara = [
    'Once extraction completes, review the reconstructed paragraphs in the live',
    'editor, copy the clean text into your wiki or knowledge base, or download a',
    'portable UTF-8 plain text file for archival storage and prompt workflows.',
  ];
  for (const line of finalPara) {
    drawLine(page2, line, marginX, y2, 11);
    y2 -= 15;
  }

  return pdfDoc.save();
}
