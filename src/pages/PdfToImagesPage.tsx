import { useCallback, useState } from 'react';
import { Archive, Download, Image as ImageIcon, Loader2, RotateCcw } from 'lucide-react';
import { OrganizeToolShell, PdfDropzone } from '../components/OrganizeToolShell';
import { getPdfPageCount } from '../lib/engineClient';
import { buildZipArchive } from '../lib/pdfOrganizeEngine';
import { renderPdfPagesToImages, type RenderedPdfImage } from '../lib/pdfSuiteEngine';
import { formatBytes, readSinglePdfFile, triggerBlobDownload } from '../lib/pdfThumbnails';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface LoadedDoc {
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  buffer: ArrayBuffer;
}

export function PdfToImagesPage() {
  const [loadedDoc, setLoadedDoc] = useState<LoadedDoc | null>(null);
  const [format, setFormat] = useState<'png' | 'jpeg'>('png');
  const [scale, setScale] = useState<number>(2);
  const [jpegQuality, setJpegQuality] = useState<number>(0.9);
  const [isRendering, setIsRendering] = useState(false);
  const [progress, setProgress] = useState<{ page: number; total: number } | null>(null);
  const [images, setImages] = useState<RenderedPdfImage[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setImages(null);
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

  const handleConvert = async () => {
    if (!loadedDoc) return;
    setError(null);
    setImages(null);
    setIsRendering(true);
    setProgress(null);

    try {
      const rendered = await renderPdfPagesToImages(
        loadedDoc.buffer,
        {
          format,
          scale,
          jpegQuality,
          baseFileName: loadedDoc.fileName,
        },
        (page, total) => setProgress({ page, total }),
      );
      setImages(rendered);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to convert PDF pages to images.');
    } finally {
      setIsRendering(false);
      setProgress(null);
    }
  };

  const handleDownloadZip = () => {
    if (!images || !loadedDoc) return;
    const baseName = loadedDoc.fileName.replace(/\.pdf$/i, '') || 'document';
    const zipBytes = buildZipArchive(
      images.map((img) => ({ fileName: img.fileName, bytes: img.bytes })),
    );
    triggerBlobDownload(zipBytes, `${baseName}-images.zip`, 'application/zip');
  };

  return (
    <OrganizeToolShell
      title="PDF to Images"
      description="Convert each PDF page into crisp PNG or JPG images directly in your browser with configurable DPI resolution."
      iconName="Image"
      categoryLabel="Convert"
      error={error}
      steps={[
        {
          title: 'Select PDF',
          description: 'Drop any multi-page document — rendering happens locally on HTML5 canvas.',
        },
        {
          title: 'Pick Format & DPI',
          description: 'Export crisp lossless PNG or compact JPG at 1x, 2x, or 3x scale.',
        },
        {
          title: 'Save Images or ZIP',
          description:
            'Download individual page images or package the full gallery in one .zip archive.',
        },
      ]}
    >
      {!loadedDoc && (
        <PdfDropzone
          iconName="Image"
          heading="Drop a PDF to export pages as images"
          hint="Render crisp PNG or JPG snapshots of every page with zero server uploads."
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
                setImages(null);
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
                  Image Format
                </label>
                <div className="mt-1.5 inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                  {(['png', 'jpeg'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => {
                        setFormat(fmt);
                        setImages(null);
                      }}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold uppercase transition ${
                        format === fmt
                          ? 'bg-brand text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {fmt === 'jpeg' ? 'JPG' : 'PNG'}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Resolution Scale
                </label>
                <select
                  value={scale}
                  onChange={(e) => {
                    setScale(Number(e.target.value));
                    setImages(null);
                  }}
                  className="mt-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-brand focus:outline-none"
                >
                  <option value={1}>1x (72 DPI — Compact)</option>
                  <option value={2}>2x (144 DPI — Sharp)</option>
                  <option value={3}>3x (216 DPI — Print High-Res)</option>
                </select>
              </div>

              {format === 'jpeg' && (
                <div>
                  <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                    JPG Quality ({Math.round(jpegQuality * 100)}%)
                  </label>
                  <input
                    type="range"
                    min={0.4}
                    max={1}
                    step={0.05}
                    value={jpegQuality}
                    onChange={(e) => {
                      setJpegQuality(Number(e.target.value));
                      setImages(null);
                    }}
                    className="mt-2.5 w-32 accent-brand"
                  />
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={isRendering}
              onClick={handleConvert}
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-hover disabled:opacity-60"
            >
              {isRendering ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {progress ? `Rendering ${progress.page}/${progress.total}...` : 'Converting...'}
                </>
              ) : (
                <>
                  <ImageIcon className="h-4 w-4" />
                  Convert {loadedDoc.pageCount} Pages
                </>
              )}
            </button>
          </div>

          {images && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-border bg-brand-light px-4 py-3">
                <div className="text-xs font-bold text-brand-dark">
                  Exported {images.length} {format.toUpperCase()} images ready for download.
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadZip}
                    className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    Download All as .ZIP
                  </button>
                  <ShareButton
                    label="Share All"
                    files={images.map((img) => ({
                      bytes: img.bytes,
                      fileName: img.fileName,
                      mimeType: img.mimeType,
                    }))}
                    className="py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {images.map((img) => (
                  <div
                    key={img.pageNumber}
                    className="flex flex-col rounded-xl border border-slate-200 bg-white p-3 shadow-2xs"
                  >
                    <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg border border-slate-100 bg-slate-100 p-2">
                      <img
                        src={img.dataUrl}
                        alt={`Rendered Page ${img.pageNumber}`}
                        className="max-h-full max-w-full object-contain shadow-2xs"
                      />
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-slate-900">
                          {img.fileName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {img.width}x{img.height}px • {formatBytes(img.bytes.byteLength)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => triggerBlobDownload(img.bytes, img.fileName, img.mimeType)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-brand-border bg-brand-light px-2.5 py-1.5 text-xs font-semibold text-brand-dark hover:bg-brand hover:text-white"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Save
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </OrganizeToolShell>
  );
}
