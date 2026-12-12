import { useCallback, useState } from 'react';
import { CheckCircle2, Download, Eraser, Loader2, RotateCcw } from 'lucide-react';
import { OrganizeToolShell, PdfDropzone } from '../components/OrganizeToolShell';
import {
  applyWatermarkToPdf,
  extractDocumentLayout,
  getPdfPageCount,
  removeWatermarkFromPdf,
} from '../lib/engineClient';
import { type RemoveWatermarkResult } from '../lib/pdfSuiteEngine';
import {
  deriveOutputFileName,
  formatBytes,
  readSinglePdfFile,
  triggerBlobDownload,
} from '../lib/pdfThumbnails';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface LoadedDoc {
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  buffer: ArrayBuffer;
  detectedCandidates: string[];
}

function detectRepeatingCandidates(
  pages: Array<{ items: Array<{ str: string; isRotated: boolean }> }>,
): string[] {
  if (pages.length < 2) return [];
  const counts = new Map<string, number>();
  for (const page of pages) {
    const uniqueOnPage = new Set<string>();
    for (const item of page.items) {
      const cleaned = item.str.trim();
      if (cleaned.length >= 3 && cleaned.length <= 42) {
        uniqueOnPage.add(cleaned);
      }
    }
    for (const phrase of uniqueOnPage) {
      counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
    }
  }

  return Array.from(counts.entries())
    .filter(([, count]) => count >= Math.max(2, Math.floor(pages.length * 0.6)))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([phrase]) => phrase);
}

export function RemoveWatermarkPdfPage() {
  const [loadedDoc, setLoadedDoc] = useState<LoadedDoc | null>(null);
  const [targetText, setTargetText] = useState('');
  const [removeAnnotations, setRemoveAnnotations] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [result, setResult] = useState<RemoveWatermarkResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setResult(null);
    setIsScanning(true);
    try {
      const pageCount = await getPdfPageCount(buffer);
      const layout = await extractDocumentLayout(buffer);
      const detectedCandidates = detectRepeatingCandidates(layout.pages);
      setLoadedDoc({
        fileName,
        fileSizeBytes: buffer.byteLength,
        pageCount,
        buffer,
        detectedCandidates,
      });
      if (detectedCandidates.length > 0) {
        setTargetText(detectedCandidates[0]);
      } else {
        setTargetText('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to scan this PDF file.');
    } finally {
      setIsScanning(false);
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

  const handleLoadWatermarkedSample = async () => {
    const sample = await generateSamplePdfBytes();
    const watermarked = await applyWatermarkToPdf(sample, {
      text: 'DRAFT SAMPLE',
      opacity: 0.25,
      fontSize: 42,
      rotationDeg: 45,
      position: 'center-diagonal',
      colorHex: '#64748b',
    });
    await loadBuffer(
      'sample-watermarked.pdf',
      watermarked.buffer.slice(
        watermarked.byteOffset,
        watermarked.byteOffset + watermarked.byteLength,
      ) as ArrayBuffer,
    );
  };

  const handleRemove = async () => {
    if (!loadedDoc) return;
    setError(null);
    setResult(null);
    setIsCleaning(true);
    try {
      const res = await removeWatermarkFromPdf(loadedDoc.buffer, {
        targetText,
        removeAnnotations,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clean watermark.');
    } finally {
      setIsCleaning(false);
    }
  };

  return (
    <OrganizeToolShell
      title="Remove Watermark PDF"
      description="Detect repeating stamp watermarks, annotation overlays, and specified text strings and strip them from your PDF."
      iconName="Eraser"
      categoryLabel="Security"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
      steps={[
        {
          title: 'Scan PDF',
          description:
            'Analyzes PDF page annotations and repeating cross-page watermark strings locally.',
        },
        {
          title: 'Choose Targets',
          description:
            'Select a detected repeating phrase or enter exact watermark text to remove.',
        },
        {
          title: 'Clean & Download',
          description: 'Strips matching stream strings and stamp annotations into a clean PDF.',
        },
      ]}
    >
      {!loadedDoc && !isScanning && (
        <PdfDropzone
          iconName="Eraser"
          heading="Drop a watermarked PDF to clean"
          hint="Auto-detects repeating text watermarks and removes PDF stamp annotations."
          buttonLabel="Select PDF File"
          sampleLabel="Try Watermarked Sample PDF"
          onFiles={handleFiles}
          onLoadSample={handleLoadWatermarkedSample}
        />
      )}

      {isScanning && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 py-14">
          <Loader2 className="h-8 w-8 animate-spin text-brand" />
          <p className="mt-3 text-sm font-semibold text-slate-800">
            Scanning PDF content streams & annotations...
          </p>
        </div>
      )}

      {loadedDoc && !isScanning && (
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
                setResult(null);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              New PDF
            </button>
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-5">
            {loadedDoc.detectedCandidates.length > 0 && (
              <div>
                <div className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Detected Repeating Phrases Across Pages
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {loadedDoc.detectedCandidates.map((phrase) => (
                    <button
                      key={phrase}
                      type="button"
                      onClick={() => {
                        setTargetText(phrase);
                        setResult(null);
                      }}
                      className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                        targetText === phrase
                          ? 'border-brand bg-brand-light text-brand-dark'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      {phrase}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                Watermark Text to Strip (Optional)
              </label>
              <input
                type="text"
                value={targetText}
                onChange={(e) => {
                  setTargetText(e.target.value);
                  setResult(null);
                }}
                placeholder="e.g. CONFIDENTIAL, DRAFT, SAMPLE"
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-brand focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={removeAnnotations}
                  onChange={(e) => {
                    setRemoveAnnotations(e.target.checked);
                    setResult(null);
                  }}
                  className="h-4 w-4 accent-brand"
                />
                <span>
                  Remove stamp and watermark annotations (keeps links, forms and comments)
                </span>
              </label>

              <button
                type="button"
                disabled={isCleaning || (!removeAnnotations && !targetText.trim())}
                onClick={handleRemove}
                className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-60"
              >
                {isCleaning ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Cleaning PDF...
                  </>
                ) : (
                  <>
                    <Eraser className="h-4 w-4" />
                    Remove Watermarks
                  </>
                )}
              </button>
            </div>
          </div>

          {result && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-border bg-brand-light p-5">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-brand-dark">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>PDF Cleanup Complete</span>
                </div>
                <p className="mt-1 text-xs text-slate-700">
                  Cleaned <strong>{result.cleanedPages}</strong> pages and stripped{' '}
                  <strong>{result.removedAnnotations}</strong> annotations (
                  {formatBytes(result.bytes.byteLength)}).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    triggerBlobDownload(
                      result.bytes,
                      deriveOutputFileName(loadedDoc.fileName, 'cleaned'),
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover"
                >
                  <Download className="h-4 w-4" />
                  Download Clean PDF
                </button>
                <ShareButton
                  size="md"
                  files={{
                    bytes: result.bytes,
                    fileName: deriveOutputFileName(loadedDoc.fileName, 'cleaned'),
                  }}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </OrganizeToolShell>
  );
}
