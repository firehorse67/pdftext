import { useCallback, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  GripVertical,
  Loader2,
  RotateCcw,
  RotateCw,
  Trash2,
} from 'lucide-react';
import {
  OrganizeToolShell,
  PageThumbnailGraphic,
  PdfDropzone,
} from '../components/OrganizeToolShell';
import { preparePdfForTools } from '../lib/pdfAccess';
import { rearrangePdfPages } from '../lib/engineClient';
import {
  formatBytes,
  renderPdfThumbnails,
  triggerBlobDownload,
  type PdfPageThumbnail,
} from '../lib/pdfThumbnails';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface PageCardItem {
  uid: string;
  originalPageNumber: number;
  dataUrl: string;
  rotationDelta: number;
}

interface LoadedRearrangeDoc {
  fileName: string;
  fileSizeBytes: number;
  buffer: ArrayBuffer;
  initialThumbnails: PdfPageThumbnail[];
}

function buildInitialCards(thumbnails: PdfPageThumbnail[]): PageCardItem[] {
  return thumbnails.map((thumb) => ({
    uid: `page-${thumb.pageNumber}-${Math.random().toString(36).slice(2, 8)}`,
    originalPageNumber: thumb.pageNumber,
    dataUrl: thumb.dataUrl,
    rotationDelta: 0,
  }));
}

export function RearrangePdfPage() {
  const [loadedDoc, setLoadedDoc] = useState<LoadedRearrangeDoc | null>(null);
  const [cards, setCards] = useState<PageCardItem[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [progress, setProgress] = useState<{ page: number; total: number } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<{
    fileName: string;
    bytes: Uint8Array;
    pageCount: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setLastSaved(null);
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
        initialThumbnails: thumbnails,
      });
      setCards(buildInitialCards(thumbnails));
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

  const moveCard = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= cards.length || fromIndex === toIndex) return;
    setLastSaved(null);
    setCards((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIndex, 1);
      copy.splice(toIndex, 0, moved);
      return copy;
    });
  };

  const rotateCard = (uid: string, delta: number) => {
    setLastSaved(null);
    setCards((prev) =>
      prev.map((card) =>
        card.uid === uid
          ? { ...card, rotationDelta: (((card.rotationDelta + delta) % 360) + 360) % 360 }
          : card,
      ),
    );
  };

  const duplicateCard = (index: number) => {
    setLastSaved(null);
    setCards((prev) => {
      const source = prev[index];
      if (!source) return prev;
      const clone: PageCardItem = {
        ...source,
        uid: `dup-${source.originalPageNumber}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      };
      const copy = [...prev];
      copy.splice(index + 1, 0, clone);
      return copy;
    });
  };

  const deleteCard = (uid: string) => {
    if (cards.length <= 1) return;
    setLastSaved(null);
    setCards((prev) => prev.filter((card) => card.uid !== uid));
  };

  const handleReverseAll = () => {
    setLastSaved(null);
    setCards((prev) => [...prev].reverse());
  };

  const handleResetAll = () => {
    if (!loadedDoc) return;
    setLastSaved(null);
    setCards(buildInitialCards(loadedDoc.initialThumbnails));
  };

  const handleSave = async () => {
    if (!loadedDoc || cards.length === 0) return;
    setError(null);
    setIsSaving(true);
    try {
      const outBytes = await rearrangePdfPages(
        loadedDoc.buffer,
        cards.map((card) => ({
          originalPageNumber: card.originalPageNumber,
          rotationDelta: card.rotationDelta,
        })),
      );
      const base = loadedDoc.fileName.replace(/\.pdf$/i, '') || 'document';
      const outName = `${base}-reordered.pdf`;
      setLastSaved({ fileName: outName, bytes: outBytes, pageCount: cards.length });
      triggerBlobDownload(outBytes, outName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save rearranged PDF.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <OrganizeToolShell
      title="Rearrange Pages"
      description="Drag and drop PDF pages to reorder, rotate, duplicate, or remove pages inside your browser."
      iconName="ArrowUpDown"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
      steps={[
        {
          title: 'Open Your PDF',
          description:
            'Load any multi-page PDF locally in browser memory or try the sample report.',
        },
        {
          title: 'Reorder, Duplicate, or Trim',
          description:
            'Drag thumbnail cards into position, rotate or duplicate pages, or remove unwanted ones.',
        },
        {
          title: 'Save New PDF',
          description:
            'Export a crisp reordered PDF without quality loss or external server uploads.',
        },
      ]}
    >
      {!loadedDoc ? (
        <PdfDropzone
          iconName="ArrowUpDown"
          heading={
            isLoading
              ? progress
                ? `Rendering page ${progress.page} of ${progress.total}...`
                : 'Loading PDF pages...'
              : 'Select a PDF file or drop it here'
          }
          hint="Drag and drop pages into a new order, duplicate key pages, rotate orientation, or remove blank sheets."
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
              <span className="font-semibold text-brand-dark">
                {cards.length} {cards.length === 1 ? 'page' : 'pages'} in output
              </span>{' '}
              <span>(originally {loadedDoc.initialThumbnails.length})</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={cards.length < 2}
                onClick={handleReverseAll}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-brand-border hover:text-brand-dark disabled:opacity-40"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                <span>Reverse Order</span>
              </button>
              <button
                type="button"
                onClick={handleResetAll}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset All</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoadedDoc(null);
                  setCards([]);
                  setLastSaved(null);
                  setError(null);
                }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                New PDF
              </button>
            </div>
          </div>

          {/* Draggable Grid */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {cards.map((card, idx) => (
              <div
                key={card.uid}
                draggable
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null && dragIndex !== idx) {
                    moveCard(dragIndex, idx);
                  }
                  setDragIndex(null);
                }}
                onDragEnd={() => setDragIndex(null)}
                className={`rounded-xl border bg-white p-2.5 transition ${
                  dragIndex === idx
                    ? 'border-brand ring-2 ring-brand/25'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="mb-2 flex items-center justify-between text-[11px] font-bold text-slate-700">
                  <span className="inline-flex items-center gap-1">
                    <GripVertical className="h-3.5 w-3.5 cursor-grab text-slate-400" />
                    <span className="rounded bg-brand-light px-1.5 py-0.5 text-brand-dark">
                      #{idx + 1}
                    </span>
                  </span>
                  <span className="text-slate-400">Orig. p.{card.originalPageNumber}</span>
                </div>

                <PageThumbnailGraphic
                  dataUrl={card.dataUrl}
                  pageNumber={card.originalPageNumber}
                  rotationDeg={card.rotationDelta}
                />

                <div className="mt-2.5 flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Move card ${idx + 1} left`}
                      disabled={idx === 0}
                      onClick={() => moveCard(idx, idx - 1)}
                      className="rounded-md border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ArrowLeft className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move card ${idx + 1} right`}
                      disabled={idx === cards.length - 1}
                      onClick={() => moveCard(idx, idx + 1)}
                      className="rounded-md border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      title="Rotate +90°"
                      aria-label={`Rotate card ${idx + 1} right`}
                      onClick={() => rotateCard(card.uid, 90)}
                      className="rounded-md border border-slate-200 bg-white p-1 text-slate-600 hover:border-brand-border hover:text-brand-dark"
                    >
                      <RotateCw className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title="Duplicate Page"
                      aria-label={`Duplicate card ${idx + 1}`}
                      onClick={() => duplicateCard(idx)}
                      className="rounded-md border border-slate-200 bg-white p-1 text-slate-600 hover:border-brand-border hover:text-brand-dark"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title="Delete Page"
                      aria-label={`Delete card ${idx + 1}`}
                      disabled={cards.length <= 1}
                      onClick={() => deleteCard(card.uid)}
                      className="rounded-md border border-slate-200 bg-white p-1 text-rose-600 hover:border-rose-200 hover:bg-rose-50 disabled:opacity-40"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Save Footer */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-5">
            <p className="text-xs text-slate-500">
              Drag cards to reorder or use the arrow buttons. Keep at least 1 page to save.
            </p>
            <button
              type="button"
              disabled={isSaving || cards.length === 0}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-hover disabled:opacity-60"
            >
              {isSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              <span>
                {isSaving
                  ? 'Saving PDF...'
                  : `Save & Download Reordered PDF (${cards.length} ${cards.length === 1 ? 'page' : 'pages'})`}
              </span>
            </button>
          </div>

          {lastSaved && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-border bg-brand-light px-4 py-3 text-xs text-brand-dark">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-brand" />
                <span>
                  Saved {lastSaved.pageCount} pages to {lastSaved.fileName} (
                  {formatBytes(lastSaved.bytes.length)})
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
