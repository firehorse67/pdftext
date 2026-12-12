import { useCallback, useMemo, useState } from 'react';
import { CheckCircle2, Download, Loader2, RotateCcw, RotateCw } from 'lucide-react';
import {
  OrganizeToolShell,
  PageThumbnailGraphic,
  PdfDropzone,
} from '../components/OrganizeToolShell';
import { preparePdfForTools } from '../lib/pdfAccess';
import { rotatePdfPages } from '../lib/engineClient';
import {
  formatBytes,
  renderPdfThumbnails,
  triggerBlobDownload,
  type PdfPageThumbnail,
} from '../lib/pdfThumbnails';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface LoadedRotateDoc {
  fileName: string;
  fileSizeBytes: number;
  buffer: ArrayBuffer;
  thumbnails: PdfPageThumbnail[];
}

function normalizeAngle(angle: number): number {
  return ((angle % 360) + 360) % 360;
}

export function RotatePdfPage() {
  const [loadedDoc, setLoadedDoc] = useState<LoadedRotateDoc | null>(null);
  const [rotations, setRotations] = useState<Record<number, number>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [progress, setProgress] = useState<{ page: number; total: number } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<{ fileName: string; bytes: Uint8Array } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setLastSaved(null);
    setRotations({});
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

  const rotatePage = (pageNumber: number, delta: number) => {
    setLastSaved(null);
    setRotations((prev) => {
      const nextAngle = normalizeAngle((prev[pageNumber] ?? 0) + delta);
      if (nextAngle === 0) {
        const copy = { ...prev };
        delete copy[pageNumber];
        return copy;
      }
      return { ...prev, [pageNumber]: nextAngle };
    });
  };

  const rotateAll = (delta: number) => {
    if (!loadedDoc) return;
    setLastSaved(null);
    setRotations((prev) => {
      const next: Record<number, number> = {};
      for (const thumb of loadedDoc.thumbnails) {
        const angle = normalizeAngle((prev[thumb.pageNumber] ?? 0) + delta);
        if (angle !== 0) {
          next[thumb.pageNumber] = angle;
        }
      }
      return next;
    });
  };

  const rotatedCount = useMemo(
    () => Object.values(rotations).filter((deg) => normalizeAngle(deg) !== 0).length,
    [rotations],
  );

  const handleSave = async () => {
    if (!loadedDoc) return;
    setError(null);
    setIsSaving(true);
    try {
      const savedBytes = await rotatePdfPages(loadedDoc.buffer, rotations);
      const base = loadedDoc.fileName.replace(/\.pdf$/i, '') || 'document';
      const outName = `${base}-rotated.pdf`;
      setLastSaved({ fileName: outName, bytes: savedBytes });
      triggerBlobDownload(savedBytes, outName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rotate PDF pages.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <OrganizeToolShell
      title="Rotate PDF"
      description="Rotate upside-down or sideways PDF pages permanently. Adjust individual pages or the whole document at once."
      iconName="RotateCw"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
      steps={[
        {
          title: 'Select or Drop a PDF',
          description: 'Load your PDF document directly in browser memory—zero uploads required.',
        },
        {
          title: 'Rotate Pages with Live Preview',
          description:
            'Rotate individual thumbnails left or right, or apply bulk rotations to all pages.',
        },
        {
          title: 'Apply & Download',
          description: 'Write the updated page rotation metadata cleanly and download the new PDF.',
        },
      ]}
    >
      {!loadedDoc ? (
        <PdfDropzone
          iconName="RotateCw"
          heading={
            isLoading
              ? progress
                ? `Rendering page ${progress.page} of ${progress.total}...`
                : 'Loading PDF pages...'
              : 'Select a PDF file or drop it here'
          }
          hint="Fix upside-down scans or mixed landscape/portrait pages with instant client-side preview."
          buttonLabel="Choose PDF File"
          sampleLabel="Try with Sample PDF (2 Pages)"
          isBusy={isLoading}
          onFiles={(files) => void handleFiles(files)}
          onLoadSample={() => void handleLoadSample()}
        />
      ) : (
        <div className="space-y-6">
          {/* Bulk Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="text-xs text-slate-600">
              <span className="font-bold text-slate-900">{loadedDoc.fileName}</span> ·{' '}
              <span>{loadedDoc.thumbnails.length} pages</span> ·{' '}
              <span className="font-semibold text-brand-dark">
                {rotatedCount} {rotatedCount === 1 ? 'page' : 'pages'} rotated
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => rotateAll(-90)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-brand-border hover:text-brand-dark"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Rotate All -90°</span>
              </button>
              <button
                type="button"
                onClick={() => rotateAll(90)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-brand-border hover:text-brand-dark"
              >
                <RotateCw className="h-3.5 w-3.5" />
                <span>Rotate All +90°</span>
              </button>
              <button
                type="button"
                disabled={rotatedCount === 0}
                onClick={() => {
                  setRotations({});
                  setLastSaved(null);
                }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                Reset Rotations
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoadedDoc(null);
                  setRotations({});
                  setLastSaved(null);
                  setError(null);
                }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                New PDF
              </button>
            </div>
          </div>

          {/* Thumbnail Grid */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {loadedDoc.thumbnails.map((thumb) => {
              const delta = rotations[thumb.pageNumber] ?? 0;
              return (
                <div
                  key={thumb.pageNumber}
                  className={`rounded-xl border bg-white p-2.5 transition ${
                    delta !== 0 ? 'border-brand ring-1 ring-brand-border' : 'border-slate-200'
                  }`}
                >
                  <PageThumbnailGraphic
                    dataUrl={thumb.dataUrl}
                    pageNumber={thumb.pageNumber}
                    rotationDeg={delta}
                  />

                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-slate-900">Page {thumb.pageNumber}</p>
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          delta !== 0
                            ? 'bg-brand-light text-brand-dark'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {delta === 0 ? '0°' : `+${delta}°`}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Rotate page ${thumb.pageNumber} left`}
                        onClick={() => rotatePage(thumb.pageNumber, -90)}
                        className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:border-brand-border hover:text-brand-dark"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Rotate page ${thumb.pageNumber} right`}
                        onClick={() => rotatePage(thumb.pageNumber, 90)}
                        className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:border-brand-border hover:text-brand-dark"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Save Footer */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-5">
            <p className="text-xs text-slate-500">
              Relative rotations are saved permanently to page dictionaries without re-encoding text
              or vector graphics.
            </p>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-hover disabled:opacity-60"
            >
              {isSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              <span>{isSaving ? 'Saving PDF...' : 'Apply & Download Rotated PDF'}</span>
            </button>
          </div>

          {lastSaved && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-border bg-brand-light px-4 py-3 text-xs text-brand-dark">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-brand" />
                <span>
                  Saved {lastSaved.fileName} ({formatBytes(lastSaved.bytes.length)})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => triggerBlobDownload(lastSaved.bytes, lastSaved.fileName)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-brand-dark ring-1 ring-brand-border hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download Again</span>
                </button>
                <ShareButton files={{ bytes: lastSaved.bytes, fileName: lastSaved.fileName }} />
              </div>
            </div>
          )}
        </div>
      )}
    </OrganizeToolShell>
  );
}
