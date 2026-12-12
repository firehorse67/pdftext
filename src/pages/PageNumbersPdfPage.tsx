import { useCallback, useState } from 'react';
import { CheckCircle2, Download, Hash, Loader2, RotateCcw } from 'lucide-react';
import {
  OrganizeToolShell,
  PageThumbnailGraphic,
  PdfDropzone,
} from '../components/OrganizeToolShell';
import { addPageNumbersToPdf } from '../lib/engineClient';
import {
  formatPageNumberLabel,
  type PageNumberFormat,
  type PageNumberPosition,
} from '../lib/pdfSuiteEngine';
import {
  deriveOutputFileName,
  formatBytes,
  readSinglePdfFile,
  renderPdfThumbnails,
  triggerBlobDownload,
  type PdfPageThumbnail,
} from '../lib/pdfThumbnails';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface LoadedDoc {
  fileName: string;
  fileSizeBytes: number;
  buffer: ArrayBuffer;
  thumbnails: PdfPageThumbnail[];
}

const POSITION_OPTIONS: Array<{ id: PageNumberPosition; label: string }> = [
  { id: 'bottom-center', label: 'Bottom Center' },
  { id: 'bottom-right', label: 'Bottom Right' },
  { id: 'bottom-left', label: 'Bottom Left' },
  { id: 'top-center', label: 'Top Center' },
  { id: 'top-right', label: 'Top Right' },
  { id: 'top-left', label: 'Top Left' },
];

const FORMAT_OPTIONS: Array<{ id: PageNumberFormat; label: string; example: string }> = [
  { id: 'n', label: '1, 2, 3', example: '1' },
  { id: 'page-n', label: 'Page 1', example: 'Page 1' },
  { id: 'n-of-total', label: '1 / Total', example: '1 / 12' },
  { id: 'page-n-of-total', label: 'Page 1 of Total', example: 'Page 1 of 12' },
];

export function PageNumbersPdfPage() {
  const [loadedDoc, setLoadedDoc] = useState<LoadedDoc | null>(null);
  const [position, setPosition] = useState<PageNumberPosition>('bottom-center');
  const [format, setFormat] = useState<PageNumberFormat>('page-n-of-total');
  const [startNumber, setStartNumber] = useState(1);
  const [fontSize, setFontSize] = useState(11);
  const [marginPt, setMarginPt] = useState(24);
  const [skipFirstPage, setSkipFirstPage] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<{ page: number; total: number } | null>(null);
  const [resultBytes, setResultBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setResultBytes(null);
    setIsLoading(true);
    setProgress(null);
    try {
      const thumbnails = await renderPdfThumbnails(buffer, 60, (page, total) =>
        setProgress({ page, total }),
      );
      setLoadedDoc({ fileName, fileSizeBytes: buffer.byteLength, buffer, thumbnails });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read this PDF file.');
    } finally {
      setIsLoading(false);
      setProgress(null);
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

  const handleApply = async () => {
    if (!loadedDoc) return;
    setError(null);
    setResultBytes(null);
    setIsProcessing(true);
    try {
      const out = await addPageNumbersToPdf(loadedDoc.buffer, {
        position,
        format,
        startNumber,
        fontSize,
        marginPt,
        skipFirstPage,
      });
      setResultBytes(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add page numbers.');
    } finally {
      setIsProcessing(false);
    }
  };

  const totalDisplayed = loadedDoc ? Math.max(1, startNumber + loadedDoc.thumbnails.length - 1) : 1;

  const badgePositionClass = (() => {
    const vert = position.startsWith('top-') ? 'top-3' : 'bottom-3';
    const horiz = position.endsWith('-left')
      ? 'left-3'
      : position.endsWith('-right')
        ? 'right-3'
        : 'left-1/2 -translate-x-1/2';
    return `${vert} ${horiz}`;
  })();

  return (
    <OrganizeToolShell
      title="Page Numbers"
      description="Add custom page numbers to your PDF with position, numbering format, starting offset, and font controls."
      iconName="Hash"
      categoryLabel="Organize"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
      steps={[
        {
          title: 'Upload PDF',
          description:
            'Drop a multi-page PDF into the browser workspace — nothing leaves your device.',
        },
        {
          title: 'Customize Numbering',
          description:
            'Pick header/footer placement, format style, starting number, and font size.',
        },
        {
          title: 'Download Result',
          description: 'Preview page badges live and download your numbered PDF immediately.',
        },
      ]}
    >
      {!loadedDoc && !isLoading && (
        <PdfDropzone
          iconName="Hash"
          heading="Drop a PDF to add page numbers"
          hint="Preview every page and configure header or footer numbering in seconds."
          buttonLabel="Select PDF File"
          sampleLabel="Try Sample Report PDF"
          onFiles={handleFiles}
          onLoadSample={handleLoadSample}
        />
      )}

      {isLoading && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 py-14">
          <Loader2 className="h-8 w-8 animate-spin text-brand" />
          <p className="mt-3 text-sm font-semibold text-slate-800">Rendering page previews...</p>
          {progress && (
            <p className="mt-1 text-xs text-slate-500">
              Page {progress.page} of {progress.total}
            </p>
          )}
        </div>
      )}

      {loadedDoc && !isLoading && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <div className="text-sm font-bold text-slate-900">{loadedDoc.fileName}</div>
              <div className="text-xs text-slate-500">
                {loadedDoc.thumbnails.length} pages • {formatBytes(loadedDoc.fileSizeBytes)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setLoadedDoc(null);
                setResultBytes(null);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              New PDF
            </button>
          </div>

          <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
            <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Position
                </label>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {POSITION_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setPosition(opt.id);
                        setResultBytes(null);
                      }}
                      className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                        position === opt.id
                          ? 'border-brand bg-brand-light text-brand-dark'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Number Format
                </label>
                <div className="mt-2 space-y-1.5">
                  {FORMAT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setFormat(opt.id);
                        setResultBytes(null);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs transition ${
                        format === opt.id
                          ? 'border-brand bg-brand-light font-semibold text-brand-dark'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <span>{opt.label}</span>
                      <span className="font-mono text-[11px] text-slate-500">{opt.example}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">Start #</label>
                  <input
                    type="number"
                    min={1}
                    value={startNumber}
                    onChange={(e) => {
                      setStartNumber(Math.max(1, Number(e.target.value) || 1));
                      setResultBytes(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Font (pt)
                  </label>
                  <input
                    type="number"
                    min={6}
                    max={48}
                    value={fontSize}
                    onChange={(e) => {
                      setFontSize(Math.max(6, Math.min(48, Number(e.target.value) || 11)));
                      setResultBytes(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Margin (pt)
                  </label>
                  <input
                    type="number"
                    min={8}
                    max={144}
                    value={marginPt}
                    onChange={(e) => {
                      setMarginPt(Math.max(8, Math.min(144, Number(e.target.value) || 24)));
                      setResultBytes(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-brand focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={skipFirstPage}
                  onChange={(e) => {
                    setSkipFirstPage(e.target.checked);
                    setResultBytes(null);
                  }}
                  className="h-4 w-4 accent-brand"
                />
                <span>Skip cover page (page 1)</span>
              </label>

              <button
                type="button"
                disabled={isProcessing}
                onClick={handleApply}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-hover disabled:opacity-60"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Adding Numbers...
                  </>
                ) : (
                  <>
                    <Hash className="h-4 w-4" />
                    Apply Page Numbers
                  </>
                )}
              </button>

              {resultBytes && (
                <div className="rounded-xl border border-brand-border bg-brand-light p-3.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-brand-dark">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Numbered PDF ready ({formatBytes(resultBytes.byteLength)})</span>
                  </div>
                  <div className="mt-2.5 flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        triggerBlobDownload(
                          resultBytes,
                          deriveOutputFileName(loadedDoc.fileName, 'numbered'),
                        )
                      }
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Numbered PDF
                    </button>
                    <ShareButton
                      files={{
                        bytes: resultBytes,
                        fileName: deriveOutputFileName(loadedDoc.fileName, 'numbered'),
                      }}
                      className="py-2"
                    />
                  </div>
                </div>
              )}
            </div>

            <div>
              <div className="mb-2 text-xs font-bold tracking-wider text-slate-400 uppercase">
                Live Preview ({loadedDoc.thumbnails.length} pages)
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {loadedDoc.thumbnails.map((thumb, idx) => {
                  const skipped = skipFirstPage && idx === 0;
                  const label = skipped
                    ? 'Skipped'
                    : formatPageNumberLabel(startNumber + idx, totalDisplayed, format);
                  return (
                    <div
                      key={thumb.pageNumber}
                      className="relative rounded-xl border border-slate-200 bg-white p-2 shadow-2xs"
                    >
                      <div className="relative">
                        <PageThumbnailGraphic
                          dataUrl={thumb.dataUrl}
                          pageNumber={thumb.pageNumber}
                        />
                        <span
                          className={`pointer-events-none absolute ${badgePositionClass} rounded-sm px-1.5 py-0.5 text-[10px] font-bold shadow-2xs ${
                            skipped
                              ? 'bg-slate-200 text-slate-600'
                              : 'border border-brand-border bg-brand-light text-brand-dark'
                          }`}
                        >
                          {label}
                        </span>
                      </div>
                      <div className="mt-1.5 text-center text-[11px] font-semibold text-slate-600">
                        PDF Page {thumb.pageNumber}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </OrganizeToolShell>
  );
}
