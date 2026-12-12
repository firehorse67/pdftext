import { useCallback, useMemo, useState } from 'react';
import { Archive, Check, CheckCircle2, Download, Loader2, RotateCcw, Scissors } from 'lucide-react';
import {
  OrganizeToolShell,
  PageThumbnailGraphic,
  PdfDropzone,
} from '../components/OrganizeToolShell';
import { preparePdfForTools } from '../lib/pdfAccess';
import { splitPdfBuffer } from '../lib/engineClient';
import {
  buildZipArchive,
  formatPageNumbersToRange,
  parsePageRangeGroups,
  type SplitMode,
  type SplitPdfOutput,
} from '../lib/pdfOrganizeEngine';
import {
  formatBytes,
  renderPdfThumbnails,
  triggerBlobDownload,
  type PdfPageThumbnail,
} from '../lib/pdfThumbnails';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface LoadedSplitDoc {
  fileName: string;
  fileSizeBytes: number;
  buffer: ArrayBuffer;
  thumbnails: PdfPageThumbnail[];
}

export function SplitPdfPage() {
  const [loadedDoc, setLoadedDoc] = useState<LoadedSplitDoc | null>(null);
  const [mode, setMode] = useState<SplitMode>('extract-single');
  const [rangeInput, setRangeInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [progress, setProgress] = useState<{ page: number; total: number } | null>(null);
  const [isSplitting, setIsSplitting] = useState(false);
  const [outputs, setOutputs] = useState<SplitPdfOutput[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setOutputs(null);
    setIsLoading(true);
    setProgress(null);

    try {
      const thumbnails = await renderPdfThumbnails(buffer, 60, (page, total) =>
        setProgress({ page, total }),
      );
      setLoadedDoc({
        fileName,
        fileSizeBytes: buffer.byteLength,
        buffer,
        thumbnails,
      });
      setRangeInput(thumbnails.length > 0 ? `1-${thumbnails.length}` : '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read this PDF document.');
    } finally {
      setIsLoading(false);
      setProgress(null);
    }
  }, []);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setError('Please choose a valid .pdf file.');
      return;
    }
    try {
      const { buffer } = await preparePdfForTools(await file.arrayBuffer(), file.name, file);
      await loadBuffer(file.name, buffer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open this PDF.');
    }
  };

  const handleLoadSample = async () => {
    const bytes = await generateSamplePdfBytes();
    await loadBuffer('sample-strategic-report.pdf', bytes.buffer.slice(0) as ArrayBuffer);
  };

  const totalPages = loadedDoc?.thumbnails.length ?? 0;

  const selectedPageSet = useMemo(() => {
    if (!loadedDoc) return new Set<number>();
    if (mode === 'every-page') {
      return new Set(loadedDoc.thumbnails.map((t) => t.pageNumber));
    }
    const groups = parsePageRangeGroups(rangeInput, totalPages);
    return new Set(groups.flat());
  }, [loadedDoc, mode, rangeInput, totalPages]);

  const togglePageSelection = (pageNum: number) => {
    if (!loadedDoc || mode === 'every-page') return;
    setOutputs(null);
    const next = new Set(selectedPageSet);
    if (next.has(pageNum)) {
      next.delete(pageNum);
    } else {
      next.add(pageNum);
    }
    setRangeInput(formatPageNumbersToRange(Array.from(next)));
  };

  const handleSplit = async () => {
    if (!loadedDoc) return;
    setError(null);
    setIsSplitting(true);
    try {
      const results = await splitPdfBuffer(loadedDoc.buffer, {
        mode,
        rangeInput,
        baseFileName: loadedDoc.fileName,
      });
      setOutputs(results);
      if (results.length === 1) {
        triggerBlobDownload(results[0].bytes, results[0].fileName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to split the PDF.');
    } finally {
      setIsSplitting(false);
    }
  };

  const handleDownloadZip = () => {
    if (!outputs || outputs.length === 0 || !loadedDoc) return;
    const base = loadedDoc.fileName.replace(/\.pdf$/i, '') || 'document';
    const zipBytes = buildZipArchive(
      outputs.map((item) => ({ fileName: item.fileName, bytes: item.bytes })),
    );
    triggerBlobDownload(zipBytes, `${base}-split.zip`, 'application/zip');
  };

  return (
    <OrganizeToolShell
      title="Split PDF"
      description="Extract specific page ranges or save every page as an individual PDF inside your browser."
      iconName="Scissors"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
      steps={[
        {
          title: 'Upload Your PDF',
          description:
            'Open any multi-page PDF locally in browser memory or load the sample report.',
        },
        {
          title: 'Pick Pages or Ranges',
          description: 'Click page previews or enter comma-separated ranges such as 1-3, 5, 7-8.',
        },
        {
          title: 'Download PDFs or ZIP',
          description:
            'Download a single extracted PDF, individual files, or a bundled .zip archive.',
        },
      ]}
    >
      {!loadedDoc ? (
        <PdfDropzone
          iconName="Scissors"
          heading={
            isLoading
              ? progress
                ? `Rendering page ${progress.page} of ${progress.total}...`
                : 'Loading PDF pages...'
              : 'Select a PDF file or drop it here'
          }
          hint="Extract selected pages into one PDF, split by custom ranges, or burst every page into individual PDFs."
          buttonLabel="Choose PDF File"
          sampleLabel="Try with Sample PDF (2 Pages)"
          isBusy={isLoading}
          onFiles={(files) => void handleFiles(files)}
          onLoadSample={() => void handleLoadSample()}
        />
      ) : (
        <div className="space-y-6">
          {/* Top Document Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="text-xs text-slate-600">
              <span className="font-bold text-slate-900">{loadedDoc.fileName}</span> ·{' '}
              <span>{totalPages} pages</span> · <span>{formatBytes(loadedDoc.fileSizeBytes)}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setLoadedDoc(null);
                setOutputs(null);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Choose Another PDF</span>
            </button>
          </div>

          {/* Mode Selector */}
          <div className="grid gap-3 md:grid-cols-3">
            {[
              {
                id: 'extract-single' as const,
                title: 'Extract Selected Pages (1 PDF)',
                hint: 'Combine selected pages into one output PDF',
              },
              {
                id: 'split-ranges' as const,
                title: 'Split by Page Ranges',
                hint: 'Create one separate PDF per comma range',
              },
              {
                id: 'every-page' as const,
                title: 'Every Page as Individual PDF',
                hint: `Save all ${totalPages} pages as individual PDFs`,
              },
            ].map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => {
                  setMode(option.id);
                  setOutputs(null);
                }}
                className={`rounded-xl border p-3.5 text-left transition ${
                  mode === option.id
                    ? 'border-brand bg-brand-light/70 ring-1 ring-brand-border'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <p className="text-xs font-bold text-slate-900">{option.title}</p>
                <p className="mt-1 text-[11px] text-slate-600">{option.hint}</p>
              </button>
            ))}
          </div>

          {/* Range Input & Action Bar */}
          <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            {mode !== 'every-page' ? (
              <div className="min-w-[240px] flex-1">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="split-range-input"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Page ranges (e.g. 1-3, 5, 7-8)
                  </label>
                  <div className="flex items-center gap-2 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        setRangeInput(totalPages > 0 ? `1-${totalPages}` : '');
                        setOutputs(null);
                      }}
                      className="text-brand-dark hover:text-brand"
                    >
                      Select All
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => {
                        setRangeInput('');
                        setOutputs(null);
                      }}
                      className="text-slate-500 hover:text-slate-800"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <input
                  id="split-range-input"
                  type="text"
                  value={rangeInput}
                  onChange={(e) => {
                    setRangeInput(e.target.value);
                    setOutputs(null);
                  }}
                  placeholder={`1-${totalPages}`}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none"
                />
              </div>
            ) : (
              <p className="text-xs text-slate-600">
                Every page (1–{totalPages}) will be saved into its own standalone PDF file.
              </p>
            )}

            <button
              type="button"
              disabled={isSplitting || (mode !== 'every-page' && selectedPageSet.size === 0)}
              onClick={() => void handleSplit()}
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-hover disabled:opacity-60"
            >
              {isSplitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Scissors className="h-4 w-4" />
              )}
              <span>
                {isSplitting
                  ? 'Splitting PDF...'
                  : mode === 'extract-single'
                    ? 'Extract Selected PDF'
                    : mode === 'split-ranges'
                      ? 'Split by Ranges'
                      : `Split All ${totalPages} Pages`}
              </span>
            </button>
          </div>

          {/* Results List */}
          {outputs && outputs.length > 0 && (
            <div className="space-y-3 rounded-xl border border-brand-border bg-brand-light/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-bold text-brand-dark">
                  <CheckCircle2 className="h-4 w-4 text-brand" />
                  <span>
                    Generated {outputs.length} PDF {outputs.length === 1 ? 'file' : 'files'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {outputs.length > 1 && (
                    <button
                      type="button"
                      onClick={handleDownloadZip}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-brand-hover"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      <span>Download All as .zip</span>
                    </button>
                  )}
                  {/* Shares the PDFs themselves: a zip can't be shared on Android, and on an
                      iPad separate PDFs are easier to save to Files. */}
                  <ShareButton
                    label={outputs.length > 1 ? 'Share All' : 'Share'}
                    files={outputs.map((out) => ({ bytes: out.bytes, fileName: out.fileName }))}
                  />
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                {outputs.map((out) => (
                  <div
                    key={out.fileName}
                    className="flex items-center justify-between gap-3 rounded-lg border border-brand-border bg-white px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-slate-900">{out.fileName}</p>
                      <p className="text-[11px] text-slate-500">
                        Pages: {formatPageNumbersToRange(out.pageNumbers)} ·{' '}
                        {formatBytes(out.bytes.length)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => triggerBlobDownload(out.bytes, out.fileName)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-brand-dark hover:border-brand-border hover:bg-brand-light"
                    >
                      <Download className="h-3 w-3" />
                      <span>Download</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Page Thumbnail Grid */}
          <div>
            <p className="mb-3 text-xs font-medium text-slate-500">
              {mode === 'every-page'
                ? 'Document page previews:'
                : 'Click any page preview to include or exclude it:'}
            </p>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
              {loadedDoc.thumbnails.map((thumb) => {
                const isSelected = selectedPageSet.has(thumb.pageNumber);
                return (
                  <button
                    key={thumb.pageNumber}
                    type="button"
                    onClick={() => togglePageSelection(thumb.pageNumber)}
                    disabled={mode === 'every-page'}
                    className={`group relative rounded-xl border p-2 text-left transition ${
                      isSelected
                        ? 'border-brand bg-brand-light/40 ring-1 ring-brand-border'
                        : 'border-slate-200 bg-white opacity-70 hover:opacity-100'
                    } ${mode === 'every-page' ? 'cursor-default' : 'cursor-pointer'}`}
                  >
                    <PageThumbnailGraphic dataUrl={thumb.dataUrl} pageNumber={thumb.pageNumber} />
                    <div className="mt-2 flex items-center justify-between px-0.5">
                      <span className="text-xs font-bold text-slate-800">
                        Page {thumb.pageNumber}
                      </span>
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${
                          isSelected
                            ? 'bg-brand text-white'
                            : 'border border-slate-300 bg-white text-transparent'
                        }`}
                      >
                        <Check className="h-3 w-3" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </OrganizeToolShell>
  );
}
