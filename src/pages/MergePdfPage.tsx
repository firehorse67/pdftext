import { useCallback, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  FilePlus2,
  GripVertical,
  Layers,
  Loader2,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { OrganizeToolShell, PdfDropzone } from '../components/OrganizeToolShell';
import { preparePdfForTools } from '../lib/pdfAccess';
import { getPdfPageCount, mergePdfBuffers } from '../lib/engineClient';
import { formatBytes, triggerBlobDownload } from '../lib/pdfThumbnails';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface MergeQueueItem {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  buffer: ArrayBuffer;
}

export function MergePdfPage() {
  const addMoreInputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<MergeQueueItem[]>([]);
  const [outputName, setOutputName] = useState('merged-document.pdf');
  const [isLoading, setIsLoading] = useState(false);
  const [isMerging, setIsMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [lastMergedResult, setLastMergedResult] = useState<{
    bytes: Uint8Array;
    fileName: string;
    totalPages: number;
  } | null>(null);

  const appendFiles = useCallback(async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    setLastMergedResult(null);

    const files = Array.from(fileList);
    const nonPdf = files.find(
      (f) => f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf'),
    );
    if (nonPdf) {
      setError(`"${nonPdf.name}" is not a PDF file. Only .pdf files can be merged.`);
      return;
    }

    setIsLoading(true);
    try {
      const parsed: MergeQueueItem[] = [];
      for (const file of files) {
        const { buffer } = await preparePdfForTools(await file.arrayBuffer(), file.name, file);
        const pageCount = await getPdfPageCount(buffer);
        parsed.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          fileName: file.name,
          fileSizeBytes: file.size,
          pageCount,
          buffer,
        });
      }
      setItems((prev) => [...prev, ...parsed]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read one of the selected PDFs.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleLoadSample = async () => {
    setError(null);
    setLastMergedResult(null);
    setIsLoading(true);
    try {
      const sample1 = await generateSamplePdfBytes();
      const sample2 = new Uint8Array(sample1);
      const buf1 = sample1.buffer.slice(0) as ArrayBuffer;
      const buf2 = sample2.buffer.slice(0) as ArrayBuffer;
      const pages1 = await getPdfPageCount(buf1);
      const pages2 = await getPdfPageCount(buf2);

      setItems([
        {
          id: `sample-1-${Date.now()}`,
          fileName: 'sample-report-part-1.pdf',
          fileSizeBytes: buf1.byteLength,
          pageCount: pages1,
          buffer: buf1,
        },
        {
          id: `sample-2-${Date.now()}`,
          fileName: 'sample-report-part-2.pdf',
          fileSizeBytes: buf2.byteLength,
          pageCount: pages2,
          buffer: buf2,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate sample PDFs.');
    } finally {
      setIsLoading(false);
    }
  };

  const moveItem = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= items.length || fromIndex === toIndex) return;
    setLastMergedResult(null);
    setItems((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIndex, 1);
      copy.splice(toIndex, 0, moved);
      return copy;
    });
  };

  const removeItem = (id: string) => {
    setLastMergedResult(null);
    setItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleReset = () => {
    setItems([]);
    setError(null);
    setLastMergedResult(null);
    setOutputName('merged-document.pdf');
  };

  const totalPages = items.reduce((sum, item) => sum + item.pageCount, 0);
  const totalBytes = items.reduce((sum, item) => sum + item.fileSizeBytes, 0);

  const handleMergeAndDownload = async () => {
    if (items.length === 0) return;
    setError(null);
    setIsMerging(true);
    try {
      const mergedBytes = await mergePdfBuffers(items.map((item) => item.buffer));
      const cleanName = (outputName.trim() || 'merged-document').replace(/\.pdf$/i, '') + '.pdf';
      setLastMergedResult({
        bytes: mergedBytes,
        fileName: cleanName,
        totalPages,
      });
      triggerBlobDownload(mergedBytes, cleanName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to merge PDF documents.');
    } finally {
      setIsMerging(false);
    }
  };

  return (
    <OrganizeToolShell
      title="Merge PDF"
      description="Combine multiple PDF files into one ordered document in seconds—processed 100% locally in your browser."
      iconName="Layers"
      error={error}
      sourcePdfs={items.map((item) => item.buffer)}
      steps={[
        {
          title: 'Select or Drop PDFs',
          description:
            'Pick multiple PDF files at once or load the sample documents into the queue.',
        },
        {
          title: 'Arrange File Order',
          description:
            'Drag and drop items or use Move Up/Down controls to set the exact sequence.',
        },
        {
          title: 'Merge & Download',
          description: 'Combine all pages in browser memory and save your single ordered PDF.',
        },
      ]}
    >
      <input
        ref={addMoreInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          void appendFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {items.length === 0 ? (
        <PdfDropzone
          iconName="Layers"
          heading={
            isLoading ? 'Reading selected PDF files...' : 'Select multiple PDFs or drop them here'
          }
          hint="Queue as many PDF files as you need, drag them into the exact order, and combine them locally."
          buttonLabel="Choose PDF Files"
          sampleLabel="Load Sample PDFs (2 Files)"
          multiple
          isBusy={isLoading}
          onFiles={(files) => void appendFiles(files)}
          onLoadSample={() => void handleLoadSample()}
        />
      ) : (
        <div
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
            }
          }}
          onDrop={(e) => {
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              e.preventDefault();
              void appendFiles(e.dataTransfer.files);
            }
          }}
          className="space-y-5"
        >
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
            <div className="text-xs text-slate-600">
              <span className="font-bold text-slate-900">{items.length}</span>{' '}
              {items.length === 1 ? 'file' : 'files'} ·{' '}
              <span className="font-bold text-slate-900">{totalPages}</span> total pages ·{' '}
              <span>{formatBytes(totalBytes)}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isLoading}
                onClick={() => addMoreInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-brand-border hover:text-brand-dark"
              >
                <FilePlus2 className="h-3.5 w-3.5 text-brand" />
                <span>Add More PDFs</span>
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Clear List</span>
              </button>
            </div>
          </div>

          {/* Ordered File List */}
          <ul className="space-y-2.5">
            {items.map((item, idx) => (
              <li
                key={item.id}
                draggable
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null && dragIndex !== idx) {
                    moveItem(dragIndex, idx);
                  }
                  setDragIndex(null);
                }}
                onDragEnd={() => setDragIndex(null)}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white px-4 py-3 transition ${
                  dragIndex === idx
                    ? 'border-brand ring-2 ring-brand/20'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span
                    className="cursor-grab text-slate-400 hover:text-slate-600"
                    title="Drag to reorder"
                  >
                    <GripVertical className="h-4 w-4" />
                  </span>
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-light text-xs font-bold text-brand-dark">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{item.fileName}</p>
                    <p className="text-xs text-slate-500">
                      {item.pageCount} {item.pageCount === 1 ? 'page' : 'pages'} ·{' '}
                      {formatBytes(item.fileSizeBytes)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={`Move ${item.fileName} up`}
                    disabled={idx === 0}
                    onClick={() => moveItem(idx, idx - 1)}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${item.fileName} down`}
                    disabled={idx === items.length - 1}
                    onClick={() => moveItem(idx, idx + 1)}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${item.fileName}`}
                    onClick={() => removeItem(item.id)}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-rose-600 hover:border-rose-200 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {/* Action Footer */}
          <div className="flex flex-wrap items-end justify-between gap-4 border-t border-slate-200 pt-5">
            <div className="w-full max-w-xs">
              <label
                htmlFor="merge-output-name"
                className="block text-xs font-semibold text-slate-700"
              >
                Output filename
              </label>
              <input
                id="merge-output-name"
                type="text"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none"
              />
            </div>

            <button
              type="button"
              disabled={isMerging || isLoading || items.length === 0}
              onClick={() => void handleMergeAndDownload()}
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-hover disabled:opacity-60"
            >
              {isMerging ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Layers className="h-4 w-4" />
              )}
              <span>
                {isMerging
                  ? 'Merging PDFs...'
                  : `Merge PDFs & Download (${totalPages} ${totalPages === 1 ? 'page' : 'pages'})`}
              </span>
            </button>
          </div>

          {lastMergedResult && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-border bg-brand-light px-4 py-3 text-xs text-brand-dark">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-brand" />
                <span>
                  Merged {lastMergedResult.totalPages} pages into {lastMergedResult.fileName} (
                  {formatBytes(lastMergedResult.bytes.length)})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    triggerBlobDownload(lastMergedResult.bytes, lastMergedResult.fileName)
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-brand-dark ring-1 ring-brand-border hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download Again</span>
                </button>
                <ShareButton
                  files={{ bytes: lastMergedResult.bytes, fileName: lastMergedResult.fileName }}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </OrganizeToolShell>
  );
}
