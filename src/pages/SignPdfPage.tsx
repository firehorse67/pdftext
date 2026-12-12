import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Loader2,
  MousePointerClick,
  PenTool,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  OrganizeToolShell,
  PageThumbnailGraphic,
  PdfDropzone,
} from '../components/OrganizeToolShell';
import { signPdfBuffer } from '../lib/engineClient';
import { type SignaturePosition } from '../lib/pdfSuiteEngine';
import {
  deriveOutputFileName,
  formatBytes,
  readSinglePdfFile,
  renderPdfPagePreview,
  renderPdfThumbnails,
  triggerBlobDownload,
  type PdfPageThumbnail,
  type RenderedPagePreview,
} from '../lib/pdfThumbnails';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface LoadedDoc {
  fileName: string;
  fileSizeBytes: number;
  buffer: ArrayBuffer;
  thumbnails: PdfPageThumbnail[];
}

function canvasDataUrlToBytes(canvas: HTMLCanvasElement): Uint8Array {
  const dataUrl = canvas.toDataURL('image/png');
  const base64 = dataUrl.split(',')[1] ?? '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function SignPdfPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const placementStageRef = useRef<HTMLDivElement>(null);

  const [loadedDoc, setLoadedDoc] = useState<LoadedDoc | null>(null);
  const [sigMode, setSigMode] = useState<'draw' | 'type'>('draw');
  const [typedName, setTypedName] = useState('Alex Morgan');
  const [hasDrawnStroke, setHasDrawnStroke] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [sigPreviewUrl, setSigPreviewUrl] = useState<string>('');
  const [inkColor, setInkColor] = useState('#0f172a');
  const [targetPage, setTargetPage] = useState<number>(1);
  const [position, setPosition] = useState<SignaturePosition>('bottom-right');
  const [customCoords, setCustomCoords] = useState<{ xRatio: number; yRatio: number } | null>(null);
  const [pagePreview, setPagePreview] = useState<RenderedPagePreview | null>(null);
  const [widthPt, setWidthPt] = useState(160);
  const [includeDate, setIncludeDate] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [isSigning, setIsSigning] = useState(false);
  const [resultBytes, setResultBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState<string | null>(null);

  const syncSigPreview = useCallback(() => {
    const canvas = canvasRef.current;
    if (canvas) {
      setSigPreviewUrl(canvas.toDataURL('image/png'));
    }
  }, []);

  const renderTypedSignatureToCanvas = useCallback((name: string, color: string) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!name.trim()) {
      setSigPreviewUrl('');
      return;
    }
    ctx.fillStyle = color;
    ctx.font = 'italic 44px Georgia, "Times New Roman", serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(name.trim(), 24, canvas.height / 2);
    setSigPreviewUrl(canvas.toDataURL('image/png'));
  }, []);

  useEffect(() => {
    if (sigMode === 'type') {
      renderTypedSignatureToCanvas(typedName, inkColor);
    }
  }, [sigMode, typedName, inkColor, loadedDoc, renderTypedSignatureToCanvas]);

  const previewPageNumber = loadedDoc
    ? targetPage === 0
      ? 1
      : Math.min(loadedDoc.thumbnails.length, Math.max(1, targetPage))
    : 1;

  useEffect(() => {
    if (!loadedDoc) {
      setPagePreview(null);
      return;
    }
    let cancelled = false;
    void renderPdfPagePreview(loadedDoc.buffer, previewPageNumber, 640)
      .then((res) => {
        if (!cancelled) setPagePreview(res);
      })
      .catch(() => {
        if (!cancelled) setPagePreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [loadedDoc, previewPageNumber]);

  const clearPad = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasDrawnStroke(false);
    setSigPreviewUrl('');
    setResultBytes(null);
  };

  const getPointerPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * canvas.width) / rect.width,
      y: ((e.clientY - rect.top) * canvas.height) / rect.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (sigMode !== 'draw') return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getPointerPos(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    setIsDrawing(true);
    setHasDrawnStroke(true);
    setResultBytes(null);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing || sigMode !== 'draw') return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pt = getPointerPos(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const handlePointerUp = () => {
    setIsDrawing(false);
    syncSigPreview();
  };

  const handleStagePlacement = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = placementStageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const xRatio = Math.min(
      0.95,
      Math.max(0.05, (e.clientX - rect.left) / Math.max(1, rect.width)),
    );
    const yRatio = Math.min(
      0.95,
      Math.max(0.05, (e.clientY - rect.top) / Math.max(1, rect.height)),
    );
    setCustomCoords({ xRatio, yRatio });
    setResultBytes(null);
  };

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setResultBytes(null);
    setCustomCoords(null);
    setIsLoading(true);
    try {
      const thumbnails = await renderPdfThumbnails(buffer, 24);
      setLoadedDoc({ fileName, fileSizeBytes: buffer.byteLength, buffer, thumbnails });
      setTargetPage(thumbnails.length > 0 ? thumbnails.length : 1);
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

  const handleSignPdf = async () => {
    if (!loadedDoc || !canvasRef.current) return;
    if (sigMode === 'draw' && !hasDrawnStroke) {
      setError('Draw your signature on the signature pad first, or switch to Type Signature.');
      return;
    }
    if (sigMode === 'type' && !typedName.trim()) {
      setError('Enter your name to generate a typed signature.');
      return;
    }

    setError(null);
    setResultBytes(null);
    setIsSigning(true);
    try {
      const sigBytes = canvasDataUrlToBytes(canvasRef.current);
      const out = await signPdfBuffer(loadedDoc.buffer, {
        pageNumber: targetPage,
        signaturePngBytes: sigBytes,
        position,
        widthPt,
        signerName: typedName.trim() || undefined,
        includeDate,
        customXRatio: customCoords?.xRatio,
        customYRatio: customCoords?.yRatio,
      });
      setResultBytes(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sign PDF.');
    } finally {
      setIsSigning(false);
    }
  };

  const overlayPosStyle = (() => {
    const pageW = pagePreview?.widthPt ?? 612;
    const widthPct = Math.min(48, Math.max(12, (widthPt / pageW) * 100));
    if (customCoords) {
      return {
        left: `${Math.min(100 - widthPct - 2, Math.max(2, customCoords.xRatio * 100 - widthPct / 2))}%`,
        top: `${Math.min(90, Math.max(3, customCoords.yRatio * 100 - 4))}%`,
        width: `${widthPct}%`,
      };
    }
    switch (position) {
      case 'bottom-left':
        return { left: '6%', top: '84%', width: `${widthPct}%` };
      case 'bottom-center':
        return { left: `${(100 - widthPct) / 2}%`, top: '84%', width: `${widthPct}%` };
      case 'center':
        return { left: `${(100 - widthPct) / 2}%`, top: '46%', width: `${widthPct}%` };
      case 'top-right':
        return { left: `${94 - widthPct}%`, top: '6%', width: `${widthPct}%` };
      case 'bottom-right':
      default:
        return { left: `${94 - widthPct}%`, top: '84%', width: `${widthPct}%` };
    }
  })();

  return (
    <OrganizeToolShell
      title="Sign PDF"
      description="Draw or type your signature locally and click directly on a page preview to place and stamp it accurately."
      iconName="PenTool"
      categoryLabel="Security"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
      steps={[
        {
          title: 'Upload Contract or PDF',
          description:
            'Open your PDF privately — documents and signatures stay strictly in memory.',
        },
        {
          title: 'Draw or Type & Click-to-Place',
          description:
            'Create your signature, pick presets or click exact coordinates directly on the page.',
        },
        {
          title: 'Stamp & Download',
          description: 'Embed a crisp transparent signature with optional date stamp and download.',
        },
      ]}
    >
      {!loadedDoc && !isLoading && (
        <PdfDropzone
          iconName="PenTool"
          heading="Drop a PDF document to sign"
          hint="Sign contracts or forms with a drawn or typed signature and interactive placement."
          buttonLabel="Select PDF File"
          sampleLabel="Try Sample Report PDF"
          onFiles={handleFiles}
          onLoadSample={handleLoadSample}
        />
      )}

      {isLoading && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 py-14">
          <Loader2 className="h-8 w-8 animate-spin text-brand" />
          <p className="mt-3 text-sm font-semibold text-slate-800">Preparing PDF pages...</p>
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

          <div className="grid gap-6 lg:grid-cols-[410px_minmax(0,1fr)]">
            <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSigMode('draw');
                      clearPad();
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                      sigMode === 'draw' ? 'bg-brand text-white' : 'text-slate-600'
                    }`}
                  >
                    Draw Signature
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSigMode('type');
                      setResultBytes(null);
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                      sigMode === 'type' ? 'bg-brand text-white' : 'text-slate-600'
                    }`}
                  >
                    Type Signature
                  </button>
                </div>

                {sigMode === 'draw' && (
                  <button
                    type="button"
                    onClick={clearPad}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear
                  </button>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600">
                  {sigMode === 'type' ? 'Full Name' : 'Signer Label (optional for stamp footer)'}
                </label>
                <input
                  type="text"
                  value={typedName}
                  onChange={(e) => {
                    setTypedName(e.target.value);
                    setResultBytes(null);
                  }}
                  placeholder="Your name"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-brand focus:outline-none"
                />
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <canvas
                  ref={canvasRef}
                  width={380}
                  height={130}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  className={`h-[130px] w-full touch-none ${
                    sigMode === 'draw' ? 'cursor-crosshair' : 'cursor-default'
                  }`}
                />
                <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
                  <span>
                    {sigMode === 'draw'
                      ? 'Sign with mouse or touch above'
                      : 'Live signature preview'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {['#0f172a', '#007a00', '#334155'].map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setInkColor(c)}
                        className={`h-4 w-4 rounded-full border ${
                          inkColor === c ? 'border-slate-900 ring-1 ring-brand' : 'border-slate-300'
                        }`}
                        style={{ backgroundColor: c }}
                        aria-label={`Ink ${c}`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Target Page
                  </label>
                  <select
                    value={targetPage}
                    onChange={(e) => {
                      setTargetPage(Number(e.target.value));
                      setResultBytes(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800"
                  >
                    <option value={0}>All Pages</option>
                    {loadedDoc.thumbnails.map((t) => (
                      <option key={t.pageNumber} value={t.pageNumber}>
                        Page {t.pageNumber}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Preset Position
                  </label>
                  <select
                    value={customCoords ? 'custom' : position}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val !== 'custom') {
                        setCustomCoords(null);
                        setPosition(val as SignaturePosition);
                        setResultBytes(null);
                      }
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800"
                  >
                    <option value="bottom-right">Bottom Right</option>
                    <option value="bottom-center">Bottom Center</option>
                    <option value="bottom-left">Bottom Left</option>
                    <option value="center">Center</option>
                    <option value="top-right">Top Right</option>
                    {customCoords && <option value="custom">Custom Click Placement</option>}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={includeDate}
                    onChange={(e) => {
                      setIncludeDate(e.target.checked);
                      setResultBytes(null);
                    }}
                    className="h-4 w-4 accent-brand"
                  />
                  <span>Include signing date stamp</span>
                </label>

                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <span>Size:</span>
                  <input
                    type="range"
                    min={90}
                    max={260}
                    value={widthPt}
                    onChange={(e) => {
                      setWidthPt(Number(e.target.value));
                      setResultBytes(null);
                    }}
                    className="w-24 accent-brand"
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={isSigning}
                onClick={handleSignPdf}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-60"
              >
                {isSigning ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Signing PDF...
                  </>
                ) : (
                  <>
                    <PenTool className="h-4 w-4" />
                    Stamp Signature onto PDF
                  </>
                )}
              </button>

              {resultBytes && (
                <div className="rounded-xl border border-brand-border bg-brand-light p-3.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-brand-dark">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Signed PDF ready ({formatBytes(resultBytes.byteLength)})</span>
                  </div>
                  <div className="mt-2.5 flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        triggerBlobDownload(
                          resultBytes,
                          deriveOutputFileName(loadedDoc.fileName, 'signed'),
                        )
                      }
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Signed PDF
                    </button>
                    <ShareButton
                      files={{
                        bytes: resultBytes,
                        fileName: deriveOutputFileName(loadedDoc.fileName, 'signed'),
                      }}
                      className="py-2"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-4">
              {/* Interactive Click-to-Place Preview Stage */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <MousePointerClick className="h-4 w-4 text-brand" />
                    Click anywhere on Page {previewPageNumber} to position signature
                  </span>
                  {customCoords && (
                    <button
                      type="button"
                      onClick={() => setCustomCoords(null)}
                      className="text-[11px] font-semibold text-brand-dark underline"
                    >
                      Reset to preset ({position})
                    </button>
                  )}
                </div>

                <div className="flex justify-center rounded-lg border border-slate-200 bg-slate-100 p-3">
                  {pagePreview ? (
                    <div
                      ref={placementStageRef}
                      onPointerDown={handleStagePlacement}
                      className="relative cursor-crosshair overflow-hidden rounded-xs border border-slate-300 bg-white shadow-sm select-none"
                      style={{ width: 'min(100%, 440px)' }}
                    >
                      <img
                        src={pagePreview.dataUrl}
                        alt={`Sign placement page ${previewPageNumber}`}
                        draggable={false}
                        className="block h-auto w-full"
                      />
                      <div
                        className="pointer-events-none absolute rounded border-2 border-dashed border-brand bg-brand-light/55 p-1"
                        style={overlayPosStyle}
                      >
                        {sigPreviewUrl ? (
                          <img
                            src={sigPreviewUrl}
                            alt="Signature preview"
                            className="h-auto w-full object-contain"
                          />
                        ) : (
                          <div className="py-1 text-center text-[10px] font-bold text-brand-dark">
                            Signature Here
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="flex h-64 items-center justify-center text-xs text-slate-500">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin text-brand" />
                      Loading interactive page...
                    </div>
                  )}
                </div>
              </div>

              <div>
                <div className="mb-2 text-xs font-bold tracking-wider text-slate-400 uppercase">
                  Pages ({loadedDoc.thumbnails.length}) — click to switch active page
                </div>
                <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
                  {loadedDoc.thumbnails.map((thumb) => {
                    const isTargeted = targetPage === 0 || targetPage === thumb.pageNumber;
                    return (
                      <button
                        key={thumb.pageNumber}
                        type="button"
                        onClick={() => {
                          setTargetPage(thumb.pageNumber);
                          setResultBytes(null);
                        }}
                        className={`rounded-xl border p-1.5 text-left transition ${
                          isTargeted
                            ? 'border-brand bg-brand-light/40 ring-1 ring-brand-border'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <PageThumbnailGraphic
                          dataUrl={thumb.dataUrl}
                          pageNumber={thumb.pageNumber}
                        />
                        <div className="mt-1 flex items-center justify-between text-[10px] font-semibold text-slate-700">
                          <span>Page {thumb.pageNumber}</span>
                          {isTargeted && (
                            <span className="rounded bg-brand-light px-1 py-0.5 text-[9px] font-bold text-brand-dark">
                              Target
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </OrganizeToolShell>
  );
}
