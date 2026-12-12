import { useCallback, useMemo, useState } from 'react';
import { Check, Copy, Download, Loader2, RotateCcw, ScanText, Search } from 'lucide-react';
import { OrganizeToolShell, PdfDropzone } from '../components/OrganizeToolShell';
import { extractDocumentLayout, getPdfPageCount } from '../lib/engineClient';
import { parsePageRangeGroups } from '../lib/pdfOrganizeEngine';
import { layOutOcrPage, type OcrPageLayout } from '../lib/ocr/ocrLayout';
import { recognizeCanvas } from '../lib/ocr/recognizePage';
import {
  formatExtractedLayout,
  type ExtractedPageLayout,
  type OutputTextFormat,
  type PdfToTextOptions,
} from '../lib/pdfToTextEngine';
import {
  deriveOutputFileName,
  formatBytes,
  readSinglePdfFile,
  triggerBlobDownload,
} from '../lib/pdfThumbnails';
import { fitScaleToCanvasLimit } from '../lib/canvasLimits';
import { openPdfDocument } from '../lib/pdfWorker';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface LoadedOcrDoc {
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  buffer: ArrayBuffer;
}

// Nothing is filtered out: OCR text is kept in full, only laid out and rejoined.
const OCR_TEXT_OPTIONS: Partial<PdfToTextOptions> = {
  skipChartsAndFigures: false,
  stripHeadersAndFooters: false,
  stripRepeatedBanners: false,
};

// Keeps very large pages within what browsers can draw and Tesseract can handle.
const MAX_IMAGE_SIDE = 5000;

/** Says what to check on a page, or returns null if it was read with confidence. */
function describeDoubts({ layout, doubtfulWords }: OcrPageLayout): string | null {
  const total = layout.items.length;
  if (total === 0) return 'No text found.';
  if (doubtfulWords.length > total * 0.25) {
    return 'Much of this page was hard to read. Compare it with the original.';
  }
  if (doubtfulWords.length === 0) return null;
  const shown = doubtfulWords.slice(0, 12).join(', ');
  const more = doubtfulWords.length - 12;
  return `Unsure of: ${shown}${more > 0 ? ` and ${more} more` : ''}`;
}

export function OcrPdfPage() {
  const [loadedDoc, setLoadedDoc] = useState<LoadedOcrDoc | null>(null);
  const [pageRange, setPageRange] = useState('');
  const [dpi, setDpi] = useState(300);
  const [language, setLanguage] = useState('eng');
  const [isRunning, setIsRunning] = useState(false);
  const [statusLabel, setStatusLabel] = useState<string>('');
  const [ocrPages, setOcrPages] = useState<ExtractedPageLayout[] | null>(null);
  const [checks, setChecks] = useState<Array<{ pageNumber: number; note: string }>>([]);
  const [outputFormat, setOutputFormat] = useState<OutputTextFormat>('txt');
  const [pageMarkers, setPageMarkers] = useState(true);
  const [ocrModeNote, setOcrModeNote] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setOcrPages(null);
    setChecks([]);
    setOcrModeNote(null);
    try {
      const pageCount = await getPdfPageCount(buffer);
      setLoadedDoc({
        fileName,
        fileSizeBytes: buffer.byteLength,
        pageCount,
        buffer,
      });
      setPageRange(pageCount > 0 ? `1-${pageCount}` : '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read this PDF file.');
    }
  }, []);

  const handleFiles = async (files: FileList | null) => {
    setError(null);
    try {
      const loaded = await readSinglePdfFile(files);
      if (loaded) await loadBuffer(loaded.fileName, loaded.buffer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid file.');
    }
  };

  const handleLoadSample = async () => {
    const bytes = await generateSamplePdfBytes();
    await loadBuffer('sample-strategic-report.pdf', bytes.buffer.slice(0) as ArrayBuffer);
  };

  const handleRunOcr = async () => {
    if (!loadedDoc) return;
    setError(null);
    setOcrPages(null);
    setChecks([]);
    setOcrModeNote(null);
    setIsRunning(true);
    setStatusLabel('Preparing PDF pages...');

    const selectedGroups = parsePageRangeGroups(pageRange, loadedDoc.pageCount);
    const targetPages = Array.from(new Set(selectedGroups.flat())).sort((a, b) => a - b);
    if (targetPages.length === 0) {
      setIsRunning(false);
      setError('Specify at least one valid page number in range.');
      return;
    }

    try {
      const { createWorker } = await import('tesseract.js');
      setStatusLabel(`Initializing Tesseract (${language}) OCR worker...`);
      // Engine and language data are served by the app itself (see ocrAssetsPlugin in vite.config.ts).
      const worker = await createWorker(language, 1, {
        workerPath: '/ocr/worker.min.js',
        corePath: '/ocr/core',
        langPath: '/ocr/lang',
        workerBlobURL: false,
      });

      try {
        const loadingTask = openPdfDocument(new Uint8Array(loadedDoc.buffer.slice(0)));
        const pdf = await loadingTask.promise;
        const pages: OcrPageLayout[] = [];
        const nextChecks: typeof checks = [];

        try {
          for (let i = 0; i < targetPages.length; i++) {
            const pageNum = targetPages[i];
            setStatusLabel(`Recognizing page ${pageNum} (${i + 1} of ${targetPages.length})...`);
            const page = await pdf.getPage(pageNum);
            const size = page.getViewport({ scale: 1 });
            const scale = fitScaleToCanvasLimit(
              size.width,
              size.height,
              Math.min(dpi / 72, MAX_IMAGE_SIDE / Math.max(size.width, size.height)),
            );
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(viewport.width));
            canvas.height = Math.max(1, Math.round(viewport.height));
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Canvas unavailable for OCR rasterization.');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvas, viewport }).promise;

            const image = await recognizeCanvas(worker, canvas);
            const pixelsPerPoint = scale * image.scale;
            const result = layOutOcrPage(
              image.page.blocks ?? [],
              {
                pageNumber: pageNum,
                width: image.width / pixelsPerPoint,
                height: image.height / pixelsPerPoint,
              },
              1 / pixelsPerPoint,
            );
            pages.push(result);
            const note = describeDoubts(result);
            if (note) nextChecks.push({ pageNumber: pageNum, note });
          }
        } finally {
          await loadingTask.destroy();
        }

        setOcrPages(pages.map((entry) => entry.layout));
        setChecks(nextChecks);
        setOcrModeNote(
          `Client-side Tesseract OCR completed on ${targetPages.length} ${targetPages.length === 1 ? 'page' : 'pages'}.`,
        );
      } finally {
        await worker.terminate();
      }
    } catch (ocrErr) {
      // If the OCR engine can't start (e.g. very old browser), fall back to the embedded text layer.
      try {
        setStatusLabel('OCR engine unavailable — extracting embedded text layer...');
        const layout = await extractDocumentLayout(loadedDoc.buffer);
        const pages = layout.pages.filter((page) => targetPages.includes(page.pageNumber));
        if (pages.some((page) => page.items.length > 0)) {
          setOcrPages(pages);
          setOcrModeNote(
            "OCR could not run here, so this is the PDF's embedded text layer instead of recognised text.",
          );
        } else {
          throw ocrErr;
        }
      } catch (fallbackErr) {
        setError(
          fallbackErr instanceof Error
            ? fallbackErr.message
            : 'OCR failed. Ensure network access to load Tesseract trained data on first run.',
        );
      }
    } finally {
      setIsRunning(false);
      setStatusLabel('');
    }
  };

  const ocrText = useMemo(
    () =>
      ocrPages &&
      formatExtractedLayout(
        {
          totalPages: Math.max(...ocrPages.map((page) => page.pageNumber)),
          pages: ocrPages,
        },
        { ...OCR_TEXT_OPTIONS, outputFormat, includePageMarkers: pageMarkers },
      ).text,
    [ocrPages, outputFormat, pageMarkers],
  );

  const handleCopy = async () => {
    if (!ocrText) return;
    await navigator.clipboard.writeText(ocrText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const filteredDisplay =
    ocrText && searchQuery.trim()
      ? ocrText
          .split('\n\n')
          .filter((para) => para.toLowerCase().includes(searchQuery.toLowerCase()))
          .join('\n\n')
      : ocrText;

  return (
    <OrganizeToolShell
      title="OCR PDF"
      description="Extract searchable plain text from scanned PDF documents locally using client-side Tesseract OCR."
      iconName="ScanText"
      categoryLabel="Convert"
      error={error}
      steps={[
        {
          title: 'Upload Scanned PDF',
          description: 'Drop any scanned or image-backed PDF directly in your browser.',
        },
        {
          title: 'Run Local OCR',
          description:
            'Pages rasterize onto local canvas memory and run through WebAssembly Tesseract.',
        },
        {
          title: 'Search & Export',
          description:
            'Copy clean recognized paragraphs or save them as a .txt or Markdown document.',
        },
      ]}
    >
      {!loadedDoc && (
        <PdfDropzone
          iconName="ScanText"
          heading="Drop a scanned PDF to run OCR"
          hint="Extracts readable text from scanned pages using WebAssembly Tesseract OCR."
          buttonLabel="Select PDF File"
          sampleLabel="Try Sample Report PDF"
          onFiles={handleFiles}
          onLoadSample={handleLoadSample}
        />
      )}

      {loadedDoc && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <div className="text-sm font-bold text-slate-900">{loadedDoc.fileName}</div>
              <div className="text-xs text-slate-500">
                {loadedDoc.pageCount} pages • {formatBytes(loadedDoc.fileSizeBytes)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setLoadedDoc(null);
                setOcrPages(null);
                setChecks([]);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              New PDF
            </button>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Page Range
                </label>
                <input
                  type="text"
                  value={pageRange}
                  onChange={(e) => setPageRange(e.target.value)}
                  placeholder={`1-${loadedDoc.pageCount}`}
                  className="mt-1 w-36 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 focus:border-brand focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Language
                </label>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
                >
                  <option value="eng">English (eng)</option>
                  <option value="fra">French (fra)</option>
                  <option value="deu">German (deu)</option>
                  <option value="spa">Spanish (spa)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Scan Resolution
                </label>
                <select
                  value={dpi}
                  onChange={(e) => setDpi(Number(e.target.value))}
                  className="mt-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
                >
                  <option value={150}>150 dpi (Fast)</option>
                  <option value={300}>300 dpi (Standard)</option>
                  <option value={400}>400 dpi (Fine Print)</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleRunOcr}
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-60"
            >
              {isRunning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Running OCR...
                </>
              ) : (
                <>
                  <ScanText className="h-4 w-4" />
                  Start OCR Recognition
                </>
              )}
            </button>
          </div>

          {statusLabel && (
            <div className="flex items-center gap-2 rounded-xl border border-brand-border bg-brand-light px-4 py-3 text-xs font-semibold text-brand-dark">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{statusLabel}</span>
            </div>
          )}

          {ocrText !== null && (
            <div className="space-y-3">
              {ocrModeNote && (
                <div className="rounded-xl border border-brand-border bg-brand-light px-4 py-2.5 text-xs font-semibold text-brand-dark">
                  {ocrModeNote}
                </div>
              )}

              {checks.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                  <strong>Check these against the original:</strong>
                  <ul className="mt-1 max-h-40 space-y-0.5 overflow-auto">
                    {checks.map((check) => (
                      <li key={check.pageNumber}>
                        Page {check.pageNumber}: {check.note}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-4 text-xs font-semibold text-slate-700">
                <label className="flex items-center gap-2">
                  Format
                  <select
                    value={outputFormat}
                    onChange={(e) => setOutputFormat(e.target.value as OutputTextFormat)}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1.5"
                  >
                    <option value="txt">Plain text (.txt)</option>
                    <option value="md">Markdown (.md)</option>
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pageMarkers}
                    onChange={(e) => setPageMarkers(e.target.checked)}
                  />
                  Page markers
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter recognized paragraphs..."
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-8 text-xs text-slate-900 focus:border-brand focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-brand" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copied ? 'Copied' : 'Copy Text'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerBlobDownload(
                        new TextEncoder().encode(ocrText),
                        deriveOutputFileName(loadedDoc.fileName, 'ocr', outputFormat),
                        outputFormat === 'md'
                          ? 'text/markdown;charset=utf-8'
                          : 'text/plain;charset=utf-8',
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download .{outputFormat}
                  </button>
                  <ShareButton
                    files={{
                      bytes: () => new TextEncoder().encode(ocrText),
                      fileName: deriveOutputFileName(loadedDoc.fileName, 'ocr', outputFormat),
                      mimeType: 'text/plain',
                    }}
                    className="py-2"
                  />
                </div>
              </div>

              <textarea
                readOnly
                value={filteredDisplay ?? ''}
                rows={16}
                className="w-full rounded-xl border border-slate-200 bg-white p-4 font-mono text-xs leading-relaxed text-slate-800 focus:border-brand focus:outline-none"
              />
            </div>
          )}
        </div>
      )}
    </OrganizeToolShell>
  );
}
