import { useCallback, useState } from 'react';
import { CheckCircle2, Download, Loader2, Minimize2, RotateCcw } from 'lucide-react';
import { OrganizeToolShell, PdfDropzone } from '../components/OrganizeToolShell';
import { compressPdfBuffer, getPdfPageCount } from '../lib/engineClient';
import { rasterizeAndCompressPdfInBrowser, type CompressPdfResult } from '../lib/pdfSuiteEngine';
import {
  deriveOutputFileName,
  formatBytes,
  readSinglePdfFile,
  triggerBlobDownload,
} from '../lib/pdfThumbnails';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

type CompressionPreset = 'lossless' | 'balanced' | 'maximum';

interface LoadedCompressDoc {
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  buffer: ArrayBuffer;
}

const PRESETS: Array<{
  id: CompressionPreset;
  title: string;
  subtitle: string;
}> = [
  {
    id: 'lossless',
    title: 'Lossless Structure Optimization',
    subtitle:
      'Rebuilds clean page trees and strips unused streams while keeping sharp selectable text.',
  },
  {
    id: 'balanced',
    title: 'Balanced Size & Quality (Recommended)',
    subtitle: 'Rasterizes heavy pages cleanly at 1.4x scale (82% JPEG quality) for strong savings.',
  },
  {
    id: 'maximum',
    title: 'Maximum Compression',
    subtitle: 'Smaller 1.0x page rasterization (65% JPEG quality) for minimum file size.',
  },
];

export function CompressPdfPage() {
  const [loadedDoc, setLoadedDoc] = useState<LoadedCompressDoc | null>(null);
  const [preset, setPreset] = useState<CompressionPreset>('lossless');
  const [stripMetadata, setStripMetadata] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<{ page: number; total: number } | null>(null);
  const [result, setResult] = useState<CompressPdfResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setResult(null);
    try {
      const pageCount = await getPdfPageCount(buffer);
      setLoadedDoc({
        fileName,
        fileSizeBytes: buffer.byteLength,
        pageCount,
        buffer,
      });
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

  const handleCompress = async () => {
    if (!loadedDoc) return;
    setError(null);
    setResult(null);
    setIsProcessing(true);
    setProgress(null);

    try {
      let res: CompressPdfResult;
      if (preset === 'lossless') {
        res = await compressPdfBuffer(loadedDoc.buffer, {
          level: 'lossless',
          stripMetadata,
        });
      } else if (preset === 'balanced') {
        res = await rasterizeAndCompressPdfInBrowser(
          loadedDoc.buffer,
          1.4,
          0.82,
          stripMetadata,
          (page, total) => setProgress({ page, total }),
        );
      } else {
        res = await rasterizeAndCompressPdfInBrowser(
          loadedDoc.buffer,
          1.0,
          0.65,
          stripMetadata,
          (page, total) => setProgress({ page, total }),
        );
      }
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF compression failed.');
    } finally {
      setIsProcessing(false);
      setProgress(null);
    }
  };

  return (
    <OrganizeToolShell
      title="Compress PDF"
      description="Reduce PDF file size directly in your browser using lossless object compaction or adjustable page optimization."
      iconName="Minimize2"
      categoryLabel="Optimize"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
      steps={[
        {
          title: 'Choose PDF',
          description:
            'Open any bulky PDF locally without uploading confidential files to external servers.',
        },
        {
          title: 'Pick Compression Level',
          description:
            'Use Lossless to keep crisp selectable text, or Balanced / Maximum for scanned PDFs.',
        },
        {
          title: 'Compare & Download',
          description: 'See exact before/after file sizes and save your smaller PDF immediately.',
        },
      ]}
    >
      {!loadedDoc && (
        <PdfDropzone
          iconName="Minimize2"
          heading="Drop a PDF to compress"
          hint="Compact document object streams, strip metadata bloat, or shrink scanned page images."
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
                {loadedDoc.pageCount} pages • Original size: {formatBytes(loadedDoc.fileSizeBytes)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setLoadedDoc(null);
                setResult(null);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              New PDF
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setPreset(item.id);
                  setResult(null);
                }}
                className={`rounded-xl border p-4 text-left transition ${
                  preset === item.id
                    ? 'border-brand bg-brand-light shadow-2xs'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="text-sm font-bold text-slate-900">{item.title}</div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{item.subtitle}</p>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={stripMetadata}
                onChange={(e) => {
                  setStripMetadata(e.target.checked);
                  setResult(null);
                }}
                className="h-4 w-4 accent-brand"
              />
              <span>Strip author, creator, and redundant PDF metadata</span>
            </label>

            <button
              type="button"
              disabled={isProcessing}
              onClick={handleCompress}
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-hover disabled:opacity-60"
            >
              {isProcessing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {progress ? `Optimizing ${progress.page}/${progress.total}...` : 'Compressing...'}
                </>
              ) : (
                <>
                  <Minimize2 className="h-4 w-4" />
                  Compress PDF
                </>
              )}
            </button>
          </div>

          {result && (
            <div className="rounded-xl border border-brand-border bg-brand-light p-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-brand-dark">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Compression Complete ({result.pageCount} pages)</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-700">
                    <span>
                      Original: <strong>{formatBytes(result.originalBytes)}</strong>
                    </span>
                    <span>
                      Compressed: <strong>{formatBytes(result.compressedBytes)}</strong>
                    </span>
                    <span>
                      Saved:{' '}
                      <strong className="text-brand-dark">
                        {formatBytes(result.savedBytes)} ({result.savedPercentage}%)
                      </strong>
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      triggerBlobDownload(
                        result.bytes,
                        deriveOutputFileName(loadedDoc.fileName, 'compressed'),
                      )
                    }
                    className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover"
                  >
                    <Download className="h-4 w-4" />
                    Download Compressed PDF
                  </button>
                  <ShareButton
                    size="md"
                    files={{
                      bytes: result.bytes,
                      fileName: deriveOutputFileName(loadedDoc.fileName, 'compressed'),
                    }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </OrganizeToolShell>
  );
}
