import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  FileImage,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { OrganizeToolShell } from '../components/OrganizeToolShell';
import { imagesToPdfBuffer } from '../lib/engineClient';
import { type ImageInputItem } from '../lib/pdfSuiteEngine';
import { fitScaleToCanvasLimit } from '../lib/canvasLimits';
import { formatBytes, triggerBlobDownload } from '../lib/pdfThumbnails';
import { ShareButton } from '../components/ShareButton';

interface QueuedImage extends ImageInputItem {
  id: string;
  previewUrl: string;
  width: number;
  height: number;
}

/** Longest side of the small preview shown in the queue. */
const PREVIEW_SIDE = 480;

/** Draws the image at `scale` on a new white canvas. */
function drawScaled(img: HTMLImageElement, scale: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((img.naturalWidth || 800) * scale));
  canvas.height = Math.max(1, Math.round((img.naturalHeight || 600) * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable to normalize image.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function previewOf(img: HTMLImageElement): string {
  const scale = Math.min(1, PREVIEW_SIDE / Math.max(img.naturalWidth, img.naturalHeight, 1));
  return drawScaled(img, scale).toDataURL('image/jpeg', 0.85);
}

async function normalizeImageFile(file: File): Promise<QueuedImage> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Unable to decode image ${file.name}`));
      el.src = objectUrl;
    });

    if (file.type === 'image/png' || file.type === 'image/jpeg') {
      // The original file goes into the PDF as it is; only a small preview is drawn.
      const bytes = new Uint8Array(await file.arrayBuffer());
      return {
        id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        bytes,
        mimeType: file.type === 'image/png' ? 'image/png' : 'image/jpeg',
        previewUrl: previewOf(img),
        width: img.naturalWidth,
        height: img.naturalHeight,
      };
    }

    // Convert WebP or other browser-supported image formats to PNG cleanly, reduced if the
    // image is too big for a canvas.
    const canvas = drawScaled(
      img,
      fitScaleToCanvasLimit(img.naturalWidth || 800, img.naturalHeight || 600, 1),
    );
    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1] ?? '';
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    return {
      id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name,
      bytes,
      mimeType: 'image/png',
      previewUrl: previewOf(img),
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function createSampleQueuedImage(title: string, accentHex: string): QueuedImage {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 420;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 640, 420);
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 0, 640, 88);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(title, 32, 54);
    ctx.fillStyle = '#334155';
    ctx.font = '18px sans-serif';
    ctx.fillText('Generated sample image ready to convert into a PDF page.', 32, 150);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(32, 190, 576, 180);
  }
  const dataUrl = canvas.toDataURL('image/png');
  const bin = atob(dataUrl.split(',')[1] ?? '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  return {
    id: `sample-${Math.random().toString(36).slice(2, 8)}`,
    name: `${title.toLowerCase().replace(/\s+/g, '-')}.png`,
    bytes,
    mimeType: 'image/png',
    previewUrl: dataUrl,
    width: 640,
    height: 420,
  };
}

export function ImagesToPdfPage() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [images, setImages] = useState<QueuedImage[]>([]);
  const [pageSize, setPageSize] = useState<'fit' | 'a4' | 'letter'>('a4');
  const [orientation, setOrientation] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [marginPt, setMarginPt] = useState<number>(20);
  const [isBuilding, setIsBuilding] = useState(false);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    setPdfBytes(null);
    const added: QueuedImage[] = [];
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) {
        setError(`Skipped unsupported file "${file.name}". Select PNG, JPG, or WebP images.`);
        continue;
      }
      try {
        added.push(await normalizeImageFile(file));
      } catch (err) {
        setError(err instanceof Error ? err.message : `Failed to load ${file.name}`);
      }
    }
    if (added.length > 0) {
      setImages((prev) => [...prev, ...added]);
    }
  };

  const handleLoadSamples = () => {
    setError(null);
    setPdfBytes(null);
    setImages([
      createSampleQueuedImage('Sample Receipt Slide 1', '#00bd00'),
      createSampleQueuedImage('Sample Diagram Slide 2', '#0f172a'),
    ]);
  };

  const moveImage = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= images.length) return;
    setPdfBytes(null);
    setImages((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const removeImage = (idx: number) => {
    setPdfBytes(null);
    setImages((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleBuildPdf = async () => {
    if (images.length === 0) return;
    setError(null);
    setPdfBytes(null);
    setIsBuilding(true);
    try {
      const out = await imagesToPdfBuffer(images, {
        pageSize,
        orientation,
        marginPt,
      });
      setPdfBytes(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create PDF from images.');
    } finally {
      setIsBuilding(false);
    }
  };

  return (
    <OrganizeToolShell
      title="Images to PDF"
      description="Convert JPG, PNG, and WebP images into a clean multi-page PDF document with page size and margin controls."
      iconName="FileImage"
      categoryLabel="Convert"
      error={error}
      steps={[
        {
          title: 'Add Images',
          description: 'Select one or multiple PNG, JPG, or WebP images directly from your device.',
        },
        {
          title: 'Order & Format',
          description:
            'Arrange page order, choose Fit, A4, or US Letter sizing, orientation, and margins.',
        },
        {
          title: 'Build & Save',
          description: 'Generate your combined PDF locally and download it with one click.',
        },
      ]}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {images.length === 0 ? (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void handleFiles(e.dataTransfer.files);
          }}
          className="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/50 px-6 py-14 text-center transition hover:border-slate-300"
        >
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-light text-brand shadow-2xs">
            <FileImage className="h-7 w-7" />
          </div>
          <h2 className="mt-4 text-lg font-bold text-slate-900">
            Drop PNG, JPG, or WebP images here
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500 sm:text-sm">
            Combine receipts, scanned sheets, or photos into a single ordered PDF file.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover"
            >
              <Upload className="h-4 w-4" />
              Select Images
            </button>
            <button
              type="button"
              onClick={handleLoadSamples}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:border-brand-border hover:text-brand-dark"
            >
              <Sparkles className="h-4 w-4 text-brand" />
              Try Sample Images
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Page Size
                </label>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(e.target.value as 'fit' | 'a4' | 'letter');
                    setPdfBytes(null);
                  }}
                  className="mt-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-brand focus:outline-none"
                >
                  <option value="a4">A4 Document</option>
                  <option value="letter">US Letter</option>
                  <option value="fit">Fit to Image Size</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Orientation
                </label>
                <select
                  value={orientation}
                  disabled={pageSize === 'fit'}
                  onChange={(e) => {
                    setOrientation(e.target.value as 'auto' | 'portrait' | 'landscape');
                    setPdfBytes(null);
                  }}
                  className="mt-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 disabled:opacity-50"
                >
                  <option value="auto">Auto per Image</option>
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Margin
                </label>
                <select
                  value={marginPt}
                  onChange={(e) => {
                    setMarginPt(Number(e.target.value));
                    setPdfBytes(null);
                  }}
                  className="mt-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
                >
                  <option value={0}>No Margin (0pt)</option>
                  <option value={20}>Small Margin (20pt)</option>
                  <option value={40}>Wide Margin (40pt)</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:border-brand-border"
              >
                <Plus className="h-4 w-4 text-brand" />
                Add Images
              </button>
              <button
                type="button"
                disabled={isBuilding}
                onClick={handleBuildPdf}
                className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-60"
              >
                {isBuilding ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Creating PDF...
                  </>
                ) : (
                  <>
                    <FileImage className="h-4 w-4" />
                    Create PDF ({images.length})
                  </>
                )}
              </button>
            </div>
          </div>

          {pdfBytes && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-border bg-brand-light px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-bold text-brand-dark">
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  Created {images.length}-page PDF ({formatBytes(pdfBytes.byteLength)})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => triggerBlobDownload(pdfBytes, 'images-combined.pdf')}
                  className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download PDF
                </button>
                <ShareButton
                  files={{ bytes: pdfBytes, fileName: 'images-combined.pdf' }}
                  className="py-2"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {images.map((item, idx) => (
              <div
                key={item.id}
                className="flex flex-col rounded-xl border border-slate-200 bg-white p-3 shadow-2xs"
              >
                <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg bg-slate-100 p-2">
                  <img
                    src={item.previewUrl}
                    alt={item.name}
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-900">
                      {idx + 1}. {item.name}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {item.width}x{item.height}px
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveImage(idx, -1)}
                      aria-label="Move earlier"
                      className="rounded-md border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === images.length - 1}
                      onClick={() => moveImage(idx, 1)}
                      aria-label="Move later"
                      className="rounded-md border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeImage(idx)}
                      aria-label="Remove image"
                      className="rounded-md border border-red-200 p-1 text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </OrganizeToolShell>
  );
}
