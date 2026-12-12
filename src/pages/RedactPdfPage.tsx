import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  MousePointerClick,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { OrganizeToolShell, PdfDropzone } from '../components/OrganizeToolShell';
import { getPdfPageCount, redactPdfBuffer } from '../lib/engineClient';
import {
  flattenPdfPagesInBrowser,
  type RedactPdfResult,
  type RedactionBox,
} from '../lib/pdfSuiteEngine';
import {
  deriveOutputFileName,
  formatBytes,
  readSinglePdfFile,
  renderPdfPagePreview,
  triggerBlobDownload,
  type RenderedPagePreview,
} from '../lib/pdfThumbnails';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface LoadedDoc {
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  buffer: ArrayBuffer;
}

interface DragSelection {
  startX: number;
  startY: number;
  currX: number;
  currY: number;
}

export function RedactPdfPage() {
  const stageRef = useRef<HTMLDivElement>(null);
  const [loadedDoc, setLoadedDoc] = useState<LoadedDoc | null>(null);
  const [termsInput, setTermsInput] = useState('Confidential, Executive');
  const [manualBoxes, setManualBoxes] = useState<RedactionBox[]>([]);
  const [boxPage, setBoxPage] = useState(1);
  const [boxRegion, setBoxRegion] = useState<'header' | 'footer' | 'custom'>('header');
  const [pagePreview, setPagePreview] = useState<RenderedPagePreview | null>(null);
  const [isRenderingPreview, setIsRenderingPreview] = useState(false);
  const [dragSel, setDragSel] = useState<DragSelection | null>(null);
  const [scrubMetadata, setScrubMetadata] = useState(true);
  const [flattenPages, setFlattenPages] = useState(true);
  const [flattenDpi, setFlattenDpi] = useState(150);
  const [resultFlattened, setResultFlattened] = useState(true);
  const [isRedacting, setIsRedacting] = useState(false);
  const [result, setResult] = useState<RedactPdfResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loadedDoc) {
      setPagePreview(null);
      return;
    }
    let cancelled = false;
    setIsRenderingPreview(true);
    void renderPdfPagePreview(loadedDoc.buffer, boxPage, 760)
      .then((preview) => {
        if (!cancelled) setPagePreview(preview);
      })
      .catch(() => {
        if (!cancelled) setPagePreview(null);
      })
      .finally(() => {
        if (!cancelled) setIsRenderingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadedDoc, boxPage]);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setResult(null);
    setManualBoxes([]);
    try {
      const pageCount = await getPdfPageCount(buffer);
      setLoadedDoc({
        fileName,
        fileSizeBytes: buffer.byteLength,
        pageCount,
        buffer,
      });
      setBoxPage(1);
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
    setTermsInput('Council, Strategic');
  };

  const handleAddPresetBox = () => {
    setResult(null);
    const pw = pagePreview?.widthPt ?? 612;
    const ph = pagePreview?.heightPt ?? 792;
    const preset: Omit<RedactionBox, 'pageNumber'> =
      boxRegion === 'header'
        ? { xPt: 36, yPt: Math.max(0, ph - 62), widthPt: pw - 72, heightPt: 48 }
        : boxRegion === 'footer'
          ? { xPt: 36, yPt: 18, widthPt: pw - 72, heightPt: 44 }
          : { xPt: 48, yPt: ph * 0.45, widthPt: Math.min(340, pw - 96), heightPt: 60 };
    setManualBoxes((prev) => [...prev, { pageNumber: boxPage, ...preset }]);
  };

  const getNormalizedCoords = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el) return { rx: 0, ry: 0 };
    const rect = el.getBoundingClientRect();
    const rx = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const ry = Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return { rx, ry };
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    if (!pagePreview) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { rx, ry } = getNormalizedCoords(e);
    setDragSel({ startX: rx, startY: ry, currX: rx, currY: ry });
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragSel) return;
    const { rx, ry } = getNormalizedCoords(e);
    setDragSel((prev) => (prev ? { ...prev, currX: rx, currY: ry } : null));
  };

  const handleStagePointerUp = () => {
    if (!dragSel || !pagePreview) {
      setDragSel(null);
      return;
    }
    const minX = Math.min(dragSel.startX, dragSel.currX);
    const minY = Math.min(dragSel.startY, dragSel.currY);
    const widthRatio = Math.abs(dragSel.currX - dragSel.startX);
    const heightRatio = Math.abs(dragSel.currY - dragSel.startY);
    setDragSel(null);

    if (widthRatio < 0.015 || heightRatio < 0.012) return;

    const newBox: RedactionBox = {
      pageNumber: boxPage,
      xPt: minX * pagePreview.widthPt,
      yPt: Math.max(0, (1 - minY - heightRatio) * pagePreview.heightPt),
      widthPt: widthRatio * pagePreview.widthPt,
      heightPt: heightRatio * pagePreview.heightPt,
    };
    setManualBoxes((prev) => [...prev, newBox]);
    setResult(null);
  };

  const handleApplyRedaction = async () => {
    if (!loadedDoc) return;
    const searchTerms = termsInput
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (searchTerms.length === 0 && manualBoxes.length === 0) {
      setError('Enter at least one word/phrase to redact or draw a redaction box on a page.');
      return;
    }

    setError(null);
    setResult(null);
    setIsRedacting(true);
    try {
      const redacted = await redactPdfBuffer(loadedDoc.buffer, {
        searchTerms,
        manualBoxes,
        scrubMetadata,
      });

      let finalBytes = redacted.bytes;
      if (flattenPages) {
        // Flatten the original and paint the boxes on the page images, above everything else.
        finalBytes = await flattenPdfPagesInBrowser(
          loadedDoc.buffer,
          flattenDpi / 72,
          scrubMetadata,
          redacted.areas,
        );
      }

      setResultFlattened(flattenPages);
      setResult({
        ...redacted,
        bytes: finalBytes,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to redact PDF.');
    } finally {
      setIsRedacting(false);
    }
  };

  const activePageBoxes = manualBoxes
    .map((box, idx) => ({ box, idx }))
    .filter((entry) => entry.box.pageNumber === boxPage);

  return (
    <OrganizeToolShell
      title="Redact PDF"
      description="Draw permanent redaction boxes visually over PDF pages, auto-redact confidential keywords, scrub metadata, and flatten pages."
      iconName="ShieldAlert"
      categoryLabel="Security"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
      steps={[
        {
          title: 'Upload Document',
          description: 'Open sensitive contracts or records privately inside browser memory.',
        },
        {
          title: 'Draw Boxes & Keywords',
          description:
            'Click-and-drag directly over the PDF page preview or list keywords to redact.',
        },
        {
          title: 'Flatten & Download',
          description:
            'Black out matches, scrub metadata, and flatten pages so redacted text cannot be copied.',
        },
      ]}
    >
      {!loadedDoc && (
        <PdfDropzone
          iconName="ShieldAlert"
          heading="Drop a PDF to redact sensitive text or regions"
          hint="Draw black redaction boxes interactively over pages and auto-match confidential phrases."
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
                setResult(null);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              New PDF
            </button>
          </div>

          <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
            <div className="space-y-4">
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Words / Phrases to Redact
                </label>
                <textarea
                  rows={3}
                  value={termsInput}
                  onChange={(e) => {
                    setTermsInput(e.target.value);
                    setResult(null);
                  }}
                  placeholder="e.g. SSN, Confidential, John Smith"
                  className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-sm text-slate-900 focus:border-brand focus:outline-none"
                />
                <p className="text-[11px] text-slate-500">
                  Comma or newline separated; not case-sensitive. Searches page text and form
                  fields, and blacks out the whole piece of text (often the full line) around each
                  match. Text inside scanned images isn&apos;t searched.
                </p>
              </div>

              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Preset & Drawn Region Boxes ({manualBoxes.length})
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={boxRegion}
                    onChange={(e) => setBoxRegion(e.target.value as 'header' | 'footer' | 'custom')}
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800"
                  >
                    <option value="header">Top Header Band</option>
                    <option value="footer">Bottom Footer Band</option>
                    <option value="custom">Center Block</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleAddPresetBox}
                    className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-light px-3 py-2 text-xs font-semibold text-brand-dark hover:bg-brand hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Preset
                  </button>
                </div>

                {manualBoxes.length > 0 && (
                  <ul className="max-h-48 space-y-1.5 overflow-y-auto pt-1">
                    {manualBoxes.map((b, idx) => (
                      <li
                        key={`${b.pageNumber}-${idx}`}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700"
                      >
                        <button
                          type="button"
                          onClick={() => setBoxPage(b.pageNumber)}
                          className="text-left hover:text-brand-dark"
                        >
                          Page {b.pageNumber} ({Math.round(b.widthPt)}x{Math.round(b.heightPt)}pt)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setManualBoxes((prev) => prev.filter((_, i) => i !== idx));
                            setResult(null);
                          }}
                          className="text-red-600 hover:text-red-700"
                          aria-label="Remove box"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={scrubMetadata}
                    onChange={(e) => {
                      setScrubMetadata(e.target.checked);
                      setResult(null);
                    }}
                    className="h-4 w-4 accent-brand"
                  />
                  <span>Scrub author & document metadata</span>
                </label>

                <fieldset className="space-y-2">
                  <legend className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                    Output
                  </legend>
                  {(
                    [
                      [
                        true,
                        'Secure: flatten pages to images (recommended)',
                        'Destroys the text under the boxes. Pages become images, so text is no longer selectable or searchable.',
                      ],
                      [
                        false,
                        'Cover only (not secure)',
                        'Draws black boxes over the text. The text underneath can still be copied, searched or extracted.',
                      ],
                    ] as const
                  ).map(([value, label, hint]) => (
                    <label
                      key={label}
                      className={`flex cursor-pointer gap-2 rounded-lg border p-2.5 text-xs ${
                        flattenPages === value
                          ? 'border-brand bg-brand-light'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <input
                        type="radio"
                        name="redact-output"
                        checked={flattenPages === value}
                        onChange={() => {
                          setFlattenPages(value);
                          setResult(null);
                        }}
                        className="mt-0.5 h-4 w-4 accent-brand"
                      />
                      <span>
                        <span
                          className={`block font-semibold ${value ? 'text-slate-800' : 'text-red-700'}`}
                        >
                          {label}
                        </span>
                        <span className="block text-slate-500">{hint}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>

                {flattenPages && (
                  <label className="flex items-center justify-between gap-3 text-xs font-medium text-slate-700">
                    <span>Page image resolution</span>
                    <select
                      value={flattenDpi}
                      onChange={(e) => {
                        setFlattenDpi(Number(e.target.value));
                        setResult(null);
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-brand focus:outline-none"
                    >
                      <option value={100}>100 dpi (smallest file)</option>
                      <option value={150}>150 dpi (default)</option>
                      <option value={200}>200 dpi (sharper)</option>
                      <option value={300}>300 dpi (print quality, large file)</option>
                    </select>
                  </label>
                )}

                <button
                  type="button"
                  disabled={isRedacting}
                  onClick={handleApplyRedaction}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-60"
                >
                  {isRedacting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Redacting & Scrubbing...
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-4 w-4" />
                      Apply Permanent Redaction
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Interactive Canvas Drawing Stage */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <MousePointerClick className="h-4 w-4 text-brand" />
                  <span>Drag across page {boxPage} to draw redaction boxes</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={boxPage <= 1}
                    onClick={() => setBoxPage((p) => Math.max(1, p - 1))}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="px-2 text-xs font-bold text-slate-800">
                    Page {boxPage} / {loadedDoc.pageCount}
                  </span>
                  <button
                    type="button"
                    disabled={boxPage >= loadedDoc.pageCount}
                    onClick={() => setBoxPage((p) => Math.min(loadedDoc.pageCount, p + 1))}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    aria-label="Next page"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="flex justify-center rounded-xl border border-slate-200 bg-slate-100 p-4">
                {isRenderingPreview || !pagePreview ? (
                  <div className="flex h-96 items-center justify-center text-xs font-semibold text-slate-500">
                    <Loader2 className="mr-2 h-5 w-5 animate-spin text-brand" />
                    Rendering interactive page canvas...
                  </div>
                ) : (
                  <div
                    ref={stageRef}
                    onPointerDown={handleStagePointerDown}
                    onPointerMove={handleStagePointerMove}
                    onPointerUp={handleStagePointerUp}
                    onPointerCancel={() => setDragSel(null)}
                    className="relative max-w-full cursor-crosshair overflow-hidden rounded-sm border border-slate-300 bg-white shadow-sm select-none touch-none"
                    style={{ width: 'min(100%, 540px)' }}
                  >
                    <img
                      src={pagePreview.dataUrl}
                      alt={`Redaction preview page ${boxPage}`}
                      draggable={false}
                      className="block h-auto w-full"
                    />

                    {activePageBoxes.map(({ box, idx }) => {
                      const leftPct = (box.xPt / pagePreview.widthPt) * 100;
                      const widthPct = (box.widthPt / pagePreview.widthPt) * 100;
                      const heightPct = (box.heightPt / pagePreview.heightPt) * 100;
                      const topPct =
                        ((pagePreview.heightPt - box.yPt - box.heightPt) / pagePreview.heightPt) *
                        100;
                      return (
                        <div
                          key={`${idx}-${box.xPt}`}
                          className="group absolute border border-white/40 bg-slate-950/90"
                          style={{
                            left: `${leftPct}%`,
                            top: `${topPct}%`,
                            width: `${widthPct}%`,
                            height: `${heightPct}%`,
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setManualBoxes((prev) => prev.filter((_, i) => i !== idx));
                              setResult(null);
                            }}
                            aria-label="Delete redaction box"
                            className="absolute -top-2 -right-2 hidden h-5 w-5 items-center justify-center rounded-full bg-red-600 text-[10px] font-bold text-white shadow group-hover:flex pointer-coarse:-top-3 pointer-coarse:-right-3 pointer-coarse:flex pointer-coarse:h-7 pointer-coarse:w-7 pointer-coarse:text-sm"
                          >
                            ×
                          </button>
                        </div>
                      );
                    })}

                    {dragSel && (
                      <div
                        className="pointer-events-none absolute border-2 border-dashed border-brand bg-brand/20"
                        style={{
                          left: `${Math.min(dragSel.startX, dragSel.currX) * 100}%`,
                          top: `${Math.min(dragSel.startY, dragSel.currY) * 100}%`,
                          width: `${Math.abs(dragSel.currX - dragSel.startX) * 100}%`,
                          height: `${Math.abs(dragSel.currY - dragSel.startY) * 100}%`,
                        }}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {result && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-border bg-brand-light p-5">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-brand-dark">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Redacted PDF Ready</span>
                </div>
                <p className="mt-1 text-xs text-slate-700">
                  Redacted <strong>{result.redactedCount}</strong> matched items/regions across{' '}
                  {result.affectedPages.length > 0
                    ? `pages ${result.affectedPages.join(', ')}`
                    : '0 matched items'}{' '}
                  ({formatBytes(result.bytes.byteLength)}).
                </p>
                {result.unmatchedTerms.length > 0 && (
                  <p role="alert" className="mt-1 text-xs font-semibold text-red-700">
                    Not found, so not redacted: {result.unmatchedTerms.join(', ')}. If you can see
                    this text in the PDF, draw a box over it.
                  </p>
                )}
                {!resultFlattened && (
                  <p className="mt-1 text-xs font-semibold text-red-700">
                    Cover only: the text under the black boxes is still in this file. Don&apos;t
                    share it as a redacted document.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    triggerBlobDownload(
                      result.bytes,
                      deriveOutputFileName(loadedDoc.fileName, 'redacted'),
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover"
                >
                  <Download className="h-4 w-4" />
                  Download Redacted PDF
                </button>
                <ShareButton
                  size="md"
                  files={{
                    bytes: result.bytes,
                    fileName: deriveOutputFileName(loadedDoc.fileName, 'redacted'),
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
