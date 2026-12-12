import { useCallback, useRef, useState } from 'react';
import { CheckCircle2, Download, Loader2, RotateCcw, Stamp, Upload } from 'lucide-react';
import {
  OrganizeToolShell,
  PageThumbnailGraphic,
  PdfDropzone,
} from '../components/OrganizeToolShell';
import { applyWatermarkToPdf } from '../lib/engineClient';
import { type WatermarkPosition } from '../lib/pdfSuiteEngine';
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

const COLOR_SWATCHES = ['#64748b', '#00bd00', '#dc2626', '#0f172a', '#d97706'];

export function WatermarkPdfPage() {
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [loadedDoc, setLoadedDoc] = useState<LoadedDoc | null>(null);
  const [text, setText] = useState('CONFIDENTIAL');
  const [position, setPosition] = useState<WatermarkPosition>('center-diagonal');
  const [opacity, setOpacity] = useState(0.25);
  const [fontSize, setFontSize] = useState(44);
  const [rotationDeg, setRotationDeg] = useState(45);
  const [colorHex, setColorHex] = useState('#64748b');
  const [logoName, setLogoName] = useState<string | null>(null);
  const [logoPngBytes, setLogoPngBytes] = useState<Uint8Array | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [resultBytes, setResultBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setResultBytes(null);
    setIsLoading(true);
    try {
      const thumbnails = await renderPdfThumbnails(buffer, 24);
      setLoadedDoc({ fileName, fileSizeBytes: buffer.byteLength, buffer, thumbnails });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read this PDF file.');
    } finally {
      setIsLoading(false);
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

  const handleLogoUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (file.type !== 'image/png' && !file.name.toLowerCase().endsWith('.png')) {
      setError('Logo watermark must be a PNG file (transparency supported).');
      return;
    }
    setError(null);
    setResultBytes(null);
    setLogoName(file.name);
    setLogoPngBytes(new Uint8Array(await file.arrayBuffer()));
  };

  const handleApplyWatermark = async () => {
    if (!loadedDoc) return;
    setError(null);
    setResultBytes(null);
    setIsApplying(true);
    try {
      const out = await applyWatermarkToPdf(loadedDoc.buffer, {
        text,
        opacity,
        fontSize,
        rotationDeg,
        position,
        colorHex,
        logoPngBytes,
      });
      setResultBytes(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply watermark.');
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <OrganizeToolShell
      title="Watermark PDF"
      description="Stamp custom text or transparent PNG logo watermarks across every page with opacity, angle, and tiling controls."
      iconName="Stamp"
      categoryLabel="Security"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
      steps={[
        {
          title: 'Upload PDF',
          description: 'Open your document locally inside the browser workspace.',
        },
        {
          title: 'Style Watermark',
          description:
            'Set custom watermark wording, optional PNG logo, placement, color, and opacity.',
        },
        {
          title: 'Apply & Save',
          description: 'Stamp all pages cleanly and download your watermarked PDF immediately.',
        },
      ]}
    >
      <input
        ref={logoInputRef}
        type="file"
        accept="image/png,.png"
        className="hidden"
        onChange={(e) => {
          void handleLogoUpload(e.target.files);
          e.target.value = '';
        }}
      />

      {!loadedDoc && !isLoading && (
        <PdfDropzone
          iconName="Stamp"
          heading="Drop a PDF to apply a watermark"
          hint="Overlay CONFIDENTIAL, DRAFT, or logo watermarks directly inside your browser."
          buttonLabel="Select PDF File"
          sampleLabel="Try Sample Report PDF"
          onFiles={handleFiles}
          onLoadSample={handleLoadSample}
        />
      )}

      {isLoading && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 py-14">
          <Loader2 className="h-8 w-8 animate-spin text-brand" />
          <p className="mt-3 text-sm font-semibold text-slate-800">Loading document pages...</p>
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

          <div className="grid gap-6 lg:grid-cols-[330px_minmax(0,1fr)]">
            <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Watermark Text
                </label>
                <input
                  type="text"
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                    setResultBytes(null);
                  }}
                  placeholder="CONFIDENTIAL"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus:border-brand focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Placement
                </label>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['center-diagonal', 'Diagonal Center'],
                      ['tiled', 'Tiled 3x3 Grid'],
                      ['top-center', 'Top Header'],
                      ['bottom-center', 'Bottom Footer'],
                    ] as Array<[WatermarkPosition, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setPosition(id);
                        if (id === 'top-center' || id === 'bottom-center') setRotationDeg(0);
                        else setRotationDeg(45);
                        setResultBytes(null);
                      }}
                      className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                        position === id
                          ? 'border-brand bg-brand-light text-brand-dark'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Opacity ({Math.round(opacity * 100)}%)
                </label>
                <input
                  type="range"
                  min={0.1}
                  max={0.9}
                  step={0.05}
                  value={opacity}
                  onChange={(e) => {
                    setOpacity(Number(e.target.value));
                    setResultBytes(null);
                  }}
                  className="mt-1.5 w-full accent-brand"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Font Size (pt)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={110}
                    value={fontSize}
                    onChange={(e) => {
                      setFontSize(Math.max(10, Math.min(110, Number(e.target.value) || 40)));
                      setResultBytes(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Angle (deg)
                  </label>
                  <input
                    type="number"
                    min={-90}
                    max={90}
                    value={rotationDeg}
                    onChange={(e) => {
                      setRotationDeg(Number(e.target.value) || 0);
                      setResultBytes(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Color
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  {COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => {
                        setColorHex(swatch);
                        setResultBytes(null);
                      }}
                      className={`h-7 w-7 rounded-full border-2 transition ${
                        colorHex === swatch
                          ? 'scale-110 border-slate-900'
                          : 'border-white shadow-xs'
                      }`}
                      style={{ backgroundColor: swatch }}
                      aria-label={`Color ${swatch}`}
                    />
                  ))}
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-brand-border"
                >
                  <Upload className="h-3.5 w-3.5 text-brand" />
                  {logoName ? `Logo: ${logoName}` : 'Optional: Add PNG Logo Stamp'}
                </button>
              </div>

              <button
                type="button"
                disabled={isApplying}
                onClick={handleApplyWatermark}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-60"
              >
                {isApplying ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Applying...
                  </>
                ) : (
                  <>
                    <Stamp className="h-4 w-4" />
                    Apply Watermark
                  </>
                )}
              </button>

              {resultBytes && (
                <div className="rounded-xl border border-brand-border bg-brand-light p-3.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-brand-dark">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Watermarked PDF ready ({formatBytes(resultBytes.byteLength)})</span>
                  </div>
                  <div className="mt-2.5 flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        triggerBlobDownload(
                          resultBytes,
                          deriveOutputFileName(loadedDoc.fileName, 'watermarked'),
                        )
                      }
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Watermarked PDF
                    </button>
                    <ShareButton
                      files={{
                        bytes: resultBytes,
                        fileName: deriveOutputFileName(loadedDoc.fileName, 'watermarked'),
                      }}
                      className="py-2"
                    />
                  </div>
                </div>
              )}
            </div>

            <div>
              <div className="mb-2 text-xs font-bold tracking-wider text-slate-400 uppercase">
                Watermark Preview
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {loadedDoc.thumbnails.map((thumb) => (
                  <div
                    key={thumb.pageNumber}
                    className="relative rounded-xl border border-slate-200 bg-white p-2 shadow-2xs"
                  >
                    <div className="relative overflow-hidden rounded-lg">
                      <PageThumbnailGraphic dataUrl={thumb.dataUrl} pageNumber={thumb.pageNumber} />
                      {text.trim() && (
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden p-2">
                          <span
                            className="text-center text-xs font-extrabold tracking-wide uppercase select-none"
                            style={{
                              color: colorHex,
                              opacity: Math.max(0.2, opacity),
                              transform: `rotate(${-rotationDeg}deg)`,
                            }}
                          >
                            {text}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="mt-1.5 text-center text-[11px] font-semibold text-slate-600">
                      Page {thumb.pageNumber}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </OrganizeToolShell>
  );
}
