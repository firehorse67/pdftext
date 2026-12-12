import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  Highlighter,
  ImagePlus,
  Loader2,
  MousePointerClick,
  RotateCcw,
  SquareCheckBig,
  SquarePen,
  Trash2,
  Type,
} from 'lucide-react';
import { OrganizeToolShell, PdfDropzone } from '../components/OrganizeToolShell';
import { editPdfBuffer, extractDocumentLayout, inspectPdfFormFields } from '../lib/engineClient';
import {
  type PdfEditFontFamily,
  type PdfEditOperation,
  type PdfFormFieldInfo,
  type PdfStampPreset,
} from '../lib/pdfSuiteEngine';
import { type ExtractedDocumentLayout, type PositionedTextItem } from '../lib/pdfToTextEngine';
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

type ActiveEditorTool = 'replace-text' | 'add-text' | 'highlight' | 'whiteout' | 'stamp';

interface LoadedEditDoc {
  fileName: string;
  fileSizeBytes: number;
  buffer: ArrayBuffer;
  layout: ExtractedDocumentLayout;
  formFields: PdfFormFieldInfo[];
}

interface EditableTextSpan {
  id: string;
  text: string;
  xPt: number;
  yFromTopPt: number;
  widthPt: number;
  heightPt: number;
  fontSizePt: number;
  isBold: boolean;
}

interface DragSelection {
  startX: number;
  startY: number;
  currX: number;
  currY: number;
}

interface UploadedImageAsset {
  name: string;
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
  dataUrl: string;
  aspectRatio: number;
}

const TEXT_COLOR_SWATCHES = ['#0f172a', '#008a00', '#dc2626', '#475569'];
const HIGHLIGHT_SWATCHES = ['#fde047', '#86efac', '#fca5a5'];

function groupPageItemsIntoSpans(
  items: PositionedTextItem[],
  pageNumber: number,
): EditableTextSpan[] {
  const horizontal = items
    .filter((it) => !it.isRotated && it.str.trim().length > 0 && it.width > 1 && it.height > 1)
    .sort((a, b) => a.baselineY - b.baselineY || a.x - b.x);

  const merged: EditableTextSpan[] = [];

  for (const item of horizontal) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const prevBaseline = prev.yFromTopPt + prev.heightPt;
      const gap = item.x - (prev.xPt + prev.widthPt);
      const sameBaseline =
        Math.abs(item.baselineY - prevBaseline) <= Math.max(2.5, item.fontSize * 0.25);
      const closeX = gap >= -4 && gap <= Math.max(6, prev.fontSizePt * 1.1);

      if (sameBaseline && closeX) {
        const needsSpace =
          gap > Math.max(1.5, prev.fontSizePt * 0.16) &&
          !/\s$/.test(prev.text) &&
          !/^\s/.test(item.str);
        const combinedRight = Math.max(prev.xPt + prev.widthPt, item.x + item.width);
        const combinedTop = Math.min(prev.yFromTopPt, item.yFromTop);
        const combinedBottom = Math.max(prev.yFromTopPt + prev.heightPt, item.baselineY);
        prev.text = `${prev.text}${needsSpace ? ' ' : ''}${item.str}`;
        prev.xPt = Math.min(prev.xPt, item.x);
        prev.yFromTopPt = combinedTop;
        prev.widthPt = Math.max(4, combinedRight - prev.xPt);
        prev.heightPt = Math.max(6, combinedBottom - combinedTop);
        prev.fontSizePt = Math.max(prev.fontSizePt, Math.round(item.fontSize));
        prev.isBold = prev.isBold || item.isBold;
        continue;
      }
    }

    merged.push({
      id: `span-${pageNumber}-${merged.length}`,
      text: item.str,
      xPt: item.x,
      yFromTopPt: item.yFromTop,
      widthPt: Math.max(8, item.width),
      heightPt: Math.max(8, item.height),
      fontSizePt: Math.max(7, Math.round(item.fontSize)),
      isBold: item.isBold,
    });
  }

  return merged;
}

export function EditPdfPage() {
  const stageRef = useRef<HTMLDivElement>(null);
  const selectedTextRef = useRef<HTMLTextAreaElement>(null);

  const [loadedDoc, setLoadedDoc] = useState<LoadedEditDoc | null>(null);
  const [selectedPage, setSelectedPage] = useState(1);
  const [pagePreview, setPagePreview] = useState<RenderedPagePreview | null>(null);
  const [isLoadingDoc, setIsLoadingDoc] = useState(false);
  const [isRenderingPreview, setIsRenderingPreview] = useState(false);

  const [activeTool, setActiveTool] = useState<ActiveEditorTool>('replace-text');
  const [operations, setOperations] = useState<PdfEditOperation[]>([]);
  const [selectedOpId, setSelectedOpId] = useState<string | null>(null);

  const [defaultFontFamily, setDefaultFontFamily] = useState<PdfEditFontFamily>('helvetica');
  const [defaultFontSize, setDefaultFontSize] = useState(12);
  const [defaultIsBold, setDefaultIsBold] = useState(false);
  const [defaultColorHex, setDefaultColorHex] = useState('#0f172a');
  const [highlightColorHex, setHighlightColorHex] = useState('#fde047');
  const [stampMode, setStampMode] = useState<'preset' | 'image'>('preset');
  const [stampPreset, setStampPreset] = useState<PdfStampPreset>('check');
  const [uploadedImage, setUploadedImage] = useState<UploadedImageAsset | null>(null);

  const [formValues, setFormValues] = useState<Record<string, string | boolean>>({});
  const [flattenForms, setFlattenForms] = useState(false);

  const [dragSel, setDragSel] = useState<DragSelection | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [resultBytes, setResultBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState<string | null>(null);

  const imagePreviewUrls = useMemo(() => {
    const map = new Map<string, string>();
    for (const op of operations) {
      if (op.kind === 'image' && op.imageBytes) {
        const copy = new Uint8Array(op.imageBytes.byteLength);
        copy.set(op.imageBytes);
        const blob = new Blob([copy.buffer], { type: op.imageMimeType ?? 'image/png' });
        map.set(op.id, URL.createObjectURL(blob));
      }
    }
    return map;
  }, [operations]);

  useEffect(() => {
    return () => {
      for (const url of imagePreviewUrls.values()) {
        URL.revokeObjectURL(url);
      }
    };
  }, [imagePreviewUrls]);

  useEffect(() => {
    if (!loadedDoc) {
      setPagePreview(null);
      return;
    }
    let cancelled = false;
    setIsRenderingPreview(true);
    void renderPdfPagePreview(loadedDoc.buffer, selectedPage, 760)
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
  }, [loadedDoc, selectedPage]);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setResultBytes(null);
    setIsLoadingDoc(true);
    setOperations([]);
    setSelectedOpId(null);
    try {
      const [layout, formFields] = await Promise.all([
        extractDocumentLayout(buffer),
        inspectPdfFormFields(buffer),
      ]);
      const initialForms: Record<string, string | boolean> = {};
      for (const f of formFields) {
        initialForms[f.name] = f.value;
      }
      setFormValues(initialForms);
      setLoadedDoc({
        fileName,
        fileSizeBytes: buffer.byteLength,
        buffer,
        layout,
        formFields,
      });
      setSelectedPage(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse this PDF file.');
    } finally {
      setIsLoadingDoc(false);
    }
  }, []);

  const handleFiles = async (files: FileList | null) => {
    setError(null);
    try {
      const loaded = await readSinglePdfFile(files);
      if (loaded) await loadBuffer(loaded.fileName, loaded.buffer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Please select a valid .pdf file.');
    }
  };

  const handleLoadSample = async () => {
    const bytes = await generateSamplePdfBytes();
    await loadBuffer(
      'sample-strategic-report.pdf',
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    );
  };

  const handleUploadImageAsset = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const isJpeg = file.type === 'image/jpeg' || /\.(jpe?g)$/i.test(file.name);
    const isPng = file.type === 'image/png' || /\.png$/i.test(file.name);
    if (!isJpeg && !isPng) {
      setError('Please choose a PNG or JPG image to insert onto the PDF.');
      return;
    }
    setError(null);
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const blob = new Blob([bytes], { type: isJpeg ? 'image/jpeg' : 'image/png' });
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.readAsDataURL(blob);
    });
    const aspectRatio = await new Promise<number>((resolve) => {
      const img = new Image();
      img.onload = () =>
        resolve(img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 1.4);
      img.onerror = () => resolve(1.4);
      img.src = dataUrl;
    });
    setUploadedImage({
      name: file.name,
      bytes,
      mimeType: isJpeg ? 'image/jpeg' : 'image/png',
      dataUrl,
      aspectRatio,
    });
    setStampMode('image');
    setActiveTool('stamp');
  };

  const pageTextSpans = useMemo(() => {
    if (!loadedDoc) return [];
    const pageLayout = loadedDoc.layout.pages.find((p) => p.pageNumber === selectedPage);
    if (!pageLayout) return [];
    return groupPageItemsIntoSpans(pageLayout.items, selectedPage);
  }, [loadedDoc, selectedPage]);

  const activePageOps = useMemo(
    () => operations.filter((op) => op.pageNumber === selectedPage),
    [operations, selectedPage],
  );

  const selectedOp = useMemo(
    () => operations.find((op) => op.id === selectedOpId) ?? null,
    [operations, selectedOpId],
  );

  const updateOp = useCallback((id: string, patch: Partial<PdfEditOperation>) => {
    setResultBytes(null);
    setOperations((prev) => prev.map((op) => (op.id === id ? { ...op, ...patch } : op)));
  }, []);

  const deleteOp = useCallback((id: string) => {
    setResultBytes(null);
    setOperations((prev) => prev.filter((op) => op.id !== id));
    setSelectedOpId((curr) => (curr === id ? null : curr));
  }, []);

  const getRelativeRatio = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)),
    };
  };

  const handleSelectTextSpan = (span: EditableTextSpan) => {
    const existing = operations.find(
      (op) =>
        op.kind === 'replace-text' &&
        op.pageNumber === selectedPage &&
        Math.abs(op.xPt - span.xPt) < 2 &&
        Math.abs(op.yFromTopPt - span.yFromTopPt) < 2,
    );
    if (existing) {
      setSelectedOpId(existing.id);
      setTimeout(() => selectedTextRef.current?.focus(), 0);
      return;
    }

    const newOp: PdfEditOperation = {
      id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      pageNumber: selectedPage,
      kind: 'replace-text',
      xPt: span.xPt,
      yFromTopPt: span.yFromTopPt,
      widthPt: span.widthPt,
      heightPt: span.heightPt,
      text: span.text,
      originalText: span.text,
      fontSizePt: span.fontSizePt,
      fontFamily: defaultFontFamily,
      isBold: span.isBold,
      colorHex: defaultColorHex,
      backgroundColorHex: '#ffffff',
    };
    setOperations((prev) => [...prev, newOp]);
    setSelectedOpId(newOp.id);
    setResultBytes(null);
    setTimeout(() => selectedTextRef.current?.focus(), 0);
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pagePreview) return;
    if (activeTool === 'highlight' || activeTool === 'whiteout') {
      const pt = getRelativeRatio(e.clientX, e.clientY);
      if (!pt) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragSel({ startX: pt.x, startY: pt.y, currX: pt.x, currY: pt.y });
      return;
    }

    if (activeTool === 'add-text') {
      const pt = getRelativeRatio(e.clientX, e.clientY);
      if (!pt) return;
      const xPt = Math.max(
        8,
        Math.min(pagePreview.widthPt - 80, Math.round(pt.x * pagePreview.widthPt)),
      );
      const yFromTopPt = Math.max(
        8,
        Math.min(
          pagePreview.heightPt - 24,
          Math.round(pt.y * pagePreview.heightPt - defaultFontSize * 0.5),
        ),
      );
      const newOp: PdfEditOperation = {
        id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        pageNumber: selectedPage,
        kind: 'add-text',
        xPt,
        yFromTopPt,
        widthPt: 150,
        heightPt: Math.max(18, Math.round(defaultFontSize * 1.4)),
        text: 'New Text',
        fontSizePt: defaultFontSize,
        fontFamily: defaultFontFamily,
        isBold: defaultIsBold,
        colorHex: defaultColorHex,
      };
      setOperations((prev) => [...prev, newOp]);
      setSelectedOpId(newOp.id);
      setResultBytes(null);
      setTimeout(() => selectedTextRef.current?.focus(), 0);
      return;
    }

    if (activeTool === 'stamp') {
      const pt = getRelativeRatio(e.clientX, e.clientY);
      if (!pt) return;

      if (stampMode === 'image') {
        if (!uploadedImage) {
          setError('Choose a PNG or JPG image first in the left panel.');
          return;
        }
        const imgW = 130;
        const imgH = Math.max(24, Math.round(imgW / Math.max(0.25, uploadedImage.aspectRatio)));
        const xPt = Math.max(
          4,
          Math.min(pagePreview.widthPt - imgW, Math.round(pt.x * pagePreview.widthPt - imgW / 2)),
        );
        const yFromTopPt = Math.max(
          4,
          Math.min(pagePreview.heightPt - imgH, Math.round(pt.y * pagePreview.heightPt - imgH / 2)),
        );
        const newOp: PdfEditOperation = {
          id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          pageNumber: selectedPage,
          kind: 'image',
          xPt,
          yFromTopPt,
          widthPt: imgW,
          heightPt: imgH,
          imageBytes: uploadedImage.bytes,
          imageMimeType: uploadedImage.mimeType,
        };
        setOperations((prev) => [...prev, newOp]);
        setSelectedOpId(newOp.id);
        setResultBytes(null);
        return;
      }

      const isSymbol = stampPreset === 'check' || stampPreset === 'cross';
      const wPt = isSymbol ? 26 : 112;
      const hPt = isSymbol ? 26 : 28;
      const defaultStampColor =
        stampPreset === 'check' || stampPreset === 'approved'
          ? '#00bd00'
          : stampPreset === 'cross' || stampPreset === 'confidential'
            ? '#dc2626'
            : '#d97706';
      const xPt = Math.max(
        4,
        Math.min(pagePreview.widthPt - wPt, Math.round(pt.x * pagePreview.widthPt - wPt / 2)),
      );
      const yFromTopPt = Math.max(
        4,
        Math.min(pagePreview.heightPt - hPt, Math.round(pt.y * pagePreview.heightPt - hPt / 2)),
      );

      const newOp: PdfEditOperation = {
        id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        pageNumber: selectedPage,
        kind: 'stamp',
        xPt,
        yFromTopPt,
        widthPt: wPt,
        heightPt: hPt,
        stampPreset,
        colorHex: defaultStampColor,
      };
      setOperations((prev) => [...prev, newOp]);
      setSelectedOpId(newOp.id);
      setResultBytes(null);
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragSel) return;
    const pt = getRelativeRatio(e.clientX, e.clientY);
    if (!pt) return;
    setDragSel((prev) => (prev ? { ...prev, currX: pt.x, currY: pt.y } : null));
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragSel || !pagePreview) {
      setDragSel(null);
      return;
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const leftRatio = Math.min(dragSel.startX, dragSel.currX);
    const topRatio = Math.min(dragSel.startY, dragSel.currY);
    const widthRatio = Math.abs(dragSel.currX - dragSel.startX);
    const heightRatio = Math.abs(dragSel.currY - dragSel.startY);
    setDragSel(null);

    const xPt = Math.round(leftRatio * pagePreview.widthPt);
    const yFromTopPt = Math.round(topRatio * pagePreview.heightPt);
    const widthPt = widthRatio < 0.015 ? 140 : Math.round(widthRatio * pagePreview.widthPt);
    const heightPt = heightRatio < 0.015 ? 18 : Math.round(heightRatio * pagePreview.heightPt);

    const newOp: PdfEditOperation = {
      id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      pageNumber: selectedPage,
      kind: activeTool === 'highlight' ? 'highlight' : 'whiteout',
      xPt,
      yFromTopPt,
      widthPt: Math.min(pagePreview.widthPt - xPt, Math.max(8, widthPt)),
      heightPt: Math.min(pagePreview.heightPt - yFromTopPt, Math.max(8, heightPt)),
      colorHex: activeTool === 'highlight' ? highlightColorHex : undefined,
      backgroundColorHex: activeTool === 'whiteout' ? '#ffffff' : undefined,
      opacity: activeTool === 'highlight' ? 0.38 : 1,
    };
    setOperations((prev) => [...prev, newOp]);
    setSelectedOpId(newOp.id);
    setResultBytes(null);
  };

  const handleExportEditedPdf = async () => {
    if (!loadedDoc) return;
    setError(null);
    setIsSaving(true);
    try {
      const editedBytes = await editPdfBuffer(loadedDoc.buffer, {
        operations,
        formFieldValues: formValues,
        flattenFormFields: flattenForms,
      });
      setResultBytes(editedBytes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save edited PDF.');
    } finally {
      setIsSaving(false);
    }
  };

  const canExport =
    loadedDoc !== null &&
    (operations.length > 0 || loadedDoc.formFields.length > 0 || flattenForms);

  return (
    <OrganizeToolShell
      title="Edit PDF"
      description="Edit existing text lines in-place, add text boxes, highlight or whiteout regions, stamp checkmarks or images, and fill PDF form fields — 100% locally in your browser."
      iconName="SquarePen"
      categoryLabel="Organize"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
      steps={[
        {
          title: 'Open PDF & Inspect Pages',
          description:
            'Detects editable text lines, form fields, and renders interactive previews privately.',
        },
        {
          title: 'Edit Text, Mark Up or Stamp',
          description:
            'Click any line to whiteout & replace, place new text boxes, highlight, or stamp.',
        },
        {
          title: 'Export Clean PDF',
          description:
            'Applies your visual edits and form fills locally with instant browser download.',
        },
      ]}
    >
      {!loadedDoc && !isLoadingDoc && (
        <PdfDropzone
          iconName="SquarePen"
          heading="Drop a PDF to edit text, add notes, or fill forms"
          hint="Click existing text lines to replace them in-place, draw highlights/whiteout patches, or stamp checkmarks."
          buttonLabel="Select PDF File"
          sampleLabel="Try Sample Report PDF"
          onFiles={handleFiles}
          onLoadSample={handleLoadSample}
        />
      )}

      {isLoadingDoc && (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <Loader2 className="h-9 w-9 animate-spin text-brand" />
          <p className="mt-3 text-sm font-semibold text-slate-800">
            Analyzing document text layout &amp; form fields...
          </p>
        </div>
      )}

      {loadedDoc && !isLoadingDoc && (
        <div className="space-y-6">
          {/* File Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <div className="text-sm font-bold text-slate-900">{loadedDoc.fileName}</div>
              <div className="text-xs text-slate-500">
                {loadedDoc.layout.totalPages} pages • {formatBytes(loadedDoc.fileSizeBytes)} •{' '}
                {operations.length} {operations.length === 1 ? 'edit' : 'edits'} queued
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {operations.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setOperations([]);
                    setSelectedOpId(null);
                    setResultBytes(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear Edits
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setLoadedDoc(null);
                  setOperations([]);
                  setSelectedOpId(null);
                  setResultBytes(null);
                  setError(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                New PDF
              </button>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
            {/* Left Sidebar Controls */}
            <div className="space-y-4">
              {/* Tool Palette */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Editor Tool
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'replace-text', label: 'Edit Text Line', icon: MousePointerClick },
                      { id: 'add-text', label: 'Add Text', icon: Type },
                      { id: 'highlight', label: 'Highlight', icon: Highlighter },
                      { id: 'whiteout', label: 'Whiteout', icon: Eraser },
                      { id: 'stamp', label: 'Stamp / Image', icon: SquareCheckBig },
                    ] as const
                  ).map((tool) => {
                    const Icon = tool.icon;
                    const active = activeTool === tool.id;
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        onClick={() => setActiveTool(tool.id)}
                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                          active
                            ? 'border-brand bg-brand text-white shadow-xs'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{tool.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Contextual Tool Options */}
                {activeTool === 'highlight' && (
                  <div className="pt-1">
                    <span className="block text-[11px] font-semibold text-slate-600">
                      Highlight Color
                    </span>
                    <div className="mt-1.5 flex items-center gap-2">
                      {HIGHLIGHT_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setHighlightColorHex(hex)}
                          aria-label={`Highlight ${hex}`}
                          className={`h-6 w-6 rounded-full border-2 ${
                            highlightColorHex === hex
                              ? 'border-slate-900 scale-110'
                              : 'border-white shadow-xs'
                          }`}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {activeTool === 'add-text' && (
                  <div className="space-y-2 border-t border-slate-200/80 pt-2.5 text-xs">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600">
                          Default Font
                        </label>
                        <select
                          value={defaultFontFamily}
                          onChange={(e) =>
                            setDefaultFontFamily(e.target.value as PdfEditFontFamily)
                          }
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-800"
                        >
                          <option value="helvetica">Helvetica / Sans</option>
                          <option value="times">Times Roman</option>
                          <option value="courier">Courier Mono</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600">
                          Size ({defaultFontSize}pt)
                        </label>
                        <input
                          type="range"
                          min={8}
                          max={36}
                          value={defaultFontSize}
                          onChange={(e) => setDefaultFontSize(Number(e.target.value))}
                          className="mt-2.5 w-full accent-brand"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={defaultIsBold}
                          onChange={(e) => setDefaultIsBold(e.target.checked)}
                          className="h-3.5 w-3.5 accent-brand"
                        />
                        Bold text
                      </label>
                      <div className="flex items-center gap-1.5">
                        {TEXT_COLOR_SWATCHES.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => setDefaultColorHex(hex)}
                            aria-label={`Text color ${hex}`}
                            className={`h-5 w-5 rounded-full border-2 ${
                              defaultColorHex === hex
                                ? 'border-brand scale-110'
                                : 'border-slate-200'
                            }`}
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {activeTool === 'stamp' && (
                  <div className="space-y-2.5 border-t border-slate-200/80 pt-2.5 text-xs">
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'check', label: '✓ Check' },
                          { id: 'cross', label: '✗ Cross' },
                          { id: 'approved', label: 'APPROVED' },
                          { id: 'draft', label: 'DRAFT' },
                          { id: 'confidential', label: 'CONFID.' },
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setStampMode('preset');
                            setStampPreset(p.id);
                          }}
                          className={`rounded-lg border px-2 py-1.5 text-[11px] font-bold transition ${
                            stampMode === 'preset' && stampPreset === p.id
                              ? 'border-brand bg-brand-light text-brand-dark'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <div>
                      <label className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-[11px] font-semibold text-slate-700 hover:border-brand hover:text-brand-dark">
                        <ImagePlus className="h-3.5 w-3.5" />
                        <span>
                          {uploadedImage
                            ? `Image: ${uploadedImage.name}`
                            : 'Or insert PNG / JPG image...'}
                        </span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg"
                          onChange={(e) => void handleUploadImageAsset(e.target.files)}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Selected Edit Inspector */}
              {selectedOp && (
                <div className="space-y-3 rounded-xl border border-brand-border bg-brand-light/40 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold tracking-wider text-brand-dark uppercase">
                      Selected{' '}
                      {selectedOp.kind === 'replace-text'
                        ? 'Text Replacement'
                        : selectedOp.kind === 'add-text'
                          ? 'Text Box'
                          : selectedOp.kind === 'highlight'
                            ? 'Highlight'
                            : selectedOp.kind === 'whiteout'
                              ? 'Whiteout Box'
                              : selectedOp.kind === 'stamp'
                                ? 'Stamp'
                                : 'Image'}
                    </span>
                    <button
                      type="button"
                      onClick={() => deleteOp(selectedOp.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="h-3 w-3" />
                      Remove
                    </button>
                  </div>

                  {(selectedOp.kind === 'replace-text' || selectedOp.kind === 'add-text') && (
                    <>
                      {selectedOp.originalText && (
                        <div className="truncate rounded-md bg-white/80 px-2.5 py-1 text-[11px] text-slate-500">
                          Original: <span className="line-through">{selectedOp.originalText}</span>
                        </div>
                      )}
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700">
                          Text Content
                        </label>
                        <textarea
                          ref={selectedTextRef}
                          rows={2}
                          value={selectedOp.text ?? ''}
                          onChange={(e) => updateOp(selectedOp.id, { text: e.target.value })}
                          placeholder="Leave blank to cover/erase text cleanly"
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-900 focus:border-brand focus:outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700">
                            Font
                          </label>
                          <select
                            value={selectedOp.fontFamily ?? 'helvetica'}
                            onChange={(e) =>
                              updateOp(selectedOp.id, {
                                fontFamily: e.target.value as PdfEditFontFamily,
                              })
                            }
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-800"
                          >
                            <option value="helvetica">Helvetica</option>
                            <option value="times">Times Roman</option>
                            <option value="courier">Courier</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700">
                            Size ({selectedOp.fontSizePt ?? 12}pt)
                          </label>
                          <input
                            type="range"
                            min={6}
                            max={42}
                            value={selectedOp.fontSizePt ?? 12}
                            onChange={(e) =>
                              updateOp(selectedOp.id, { fontSizePt: Number(e.target.value) })
                            }
                            className="mt-2.5 w-full accent-brand"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedOp.isBold)}
                            onChange={(e) => updateOp(selectedOp.id, { isBold: e.target.checked })}
                            className="h-3.5 w-3.5 accent-brand"
                          />
                          Bold
                        </label>
                        {selectedOp.kind === 'add-text' && (
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                            <input
                              type="checkbox"
                              checked={Boolean(selectedOp.backgroundColorHex)}
                              onChange={(e) =>
                                updateOp(selectedOp.id, {
                                  backgroundColorHex: e.target.checked ? '#ffffff' : undefined,
                                })
                              }
                              className="h-3.5 w-3.5 accent-brand"
                            />
                            White backdrop
                          </label>
                        )}
                        <div className="flex items-center gap-1">
                          {TEXT_COLOR_SWATCHES.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              onClick={() => updateOp(selectedOp.id, { colorHex: hex })}
                              className={`h-4 w-4 rounded-full border ${
                                (selectedOp.colorHex ?? '#0f172a') === hex
                                  ? 'border-brand ring-1 ring-brand'
                                  : 'border-slate-300'
                              }`}
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                      </div>
                    </>
                  )}

                  {/* Position & Size Nudge Controls */}
                  {pagePreview && (
                    <div className="grid grid-cols-2 gap-2 border-t border-brand-border/60 pt-2 text-[11px]">
                      <div>
                        <label className="block font-semibold text-slate-600">
                          X ({Math.round(selectedOp.xPt)}pt)
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(10, Math.round(pagePreview.widthPt - 10))}
                          value={Math.round(selectedOp.xPt)}
                          onChange={(e) => updateOp(selectedOp.id, { xPt: Number(e.target.value) })}
                          className="mt-1 w-full accent-brand"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-600">
                          Y ({Math.round(selectedOp.yFromTopPt)}pt)
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(10, Math.round(pagePreview.heightPt - 10))}
                          value={Math.round(selectedOp.yFromTopPt)}
                          onChange={(e) =>
                            updateOp(selectedOp.id, { yFromTopPt: Number(e.target.value) })
                          }
                          className="mt-1 w-full accent-brand"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Embedded AcroForm Fields */}
              {loadedDoc.formFields.length > 0 && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                    PDF Form Fields ({loadedDoc.formFields.length})
                  </div>
                  <div className="max-h-56 space-y-2.5 overflow-y-auto pr-1">
                    {loadedDoc.formFields.map((field) => (
                      <div
                        key={field.name}
                        className="rounded-lg border border-slate-200 bg-white p-2.5"
                      >
                        <label className="block text-[11px] font-semibold text-slate-700">
                          {field.name}
                        </label>
                        {field.type === 'text' && (
                          <input
                            type="text"
                            value={String(formValues[field.name] ?? '')}
                            onChange={(e) => {
                              setResultBytes(null);
                              setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }));
                            }}
                            className="mt-1 w-full rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-900 focus:border-brand focus:outline-none"
                          />
                        )}
                        {field.type === 'checkbox' && (
                          <label className="mt-1.5 inline-flex items-center gap-2 text-xs text-slate-700">
                            <input
                              type="checkbox"
                              checked={Boolean(formValues[field.name])}
                              onChange={(e) => {
                                setResultBytes(null);
                                setFormValues((prev) => ({
                                  ...prev,
                                  [field.name]: e.target.checked,
                                }));
                              }}
                              className="h-4 w-4 accent-brand"
                            />
                            Checked
                          </label>
                        )}
                        {(field.type === 'dropdown' ||
                          field.type === 'option-list' ||
                          field.type === 'radio') && (
                          <select
                            value={String(formValues[field.name] ?? '')}
                            onChange={(e) => {
                              setResultBytes(null);
                              setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }));
                            }}
                            className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900"
                          >
                            <option value="">-- Select --</option>
                            {(field.options ?? []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={flattenForms}
                      onChange={(e) => {
                        setResultBytes(null);
                        setFlattenForms(e.target.checked);
                      }}
                      className="h-4 w-4 accent-brand"
                    />
                    Flatten filled form fields on export
                  </label>
                </div>
              )}

              {/* Export Action */}
              <button
                type="button"
                disabled={isSaving || !canExport}
                onClick={() => void handleExportEditedPdf()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-60"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Applying Edits...</span>
                  </>
                ) : (
                  <>
                    <SquarePen className="h-4 w-4" />
                    <span>Apply Edits &amp; Export PDF</span>
                  </>
                )}
              </button>
            </div>

            {/* Right Interactive Page Canvas */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="text-xs font-medium text-slate-600">
                  {activeTool === 'replace-text' &&
                    `Click any highlighted text span (${pageTextSpans.length} detected) to edit or erase in-place.`}
                  {activeTool === 'add-text' && 'Click anywhere on the page to add a new text box.'}
                  {(activeTool === 'highlight' || activeTool === 'whiteout') &&
                    `Click and drag anywhere on the page to draw a ${activeTool} box.`}
                  {activeTool === 'stamp' &&
                    (stampMode === 'image'
                      ? 'Click anywhere on the page to place the uploaded image.'
                      : `Click anywhere on the page to place a "${stampPreset}" stamp.`)}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={selectedPage <= 1}
                    onClick={() => setSelectedPage((p) => Math.max(1, p - 1))}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="min-w-20 text-center text-xs font-semibold text-slate-700">
                    Page {selectedPage} / {loadedDoc.layout.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={selectedPage >= loadedDoc.layout.totalPages}
                    onClick={() =>
                      setSelectedPage((p) => Math.min(loadedDoc.layout.totalPages, p + 1))
                    }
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
                    className={`relative max-w-full overflow-hidden rounded-sm border border-slate-300 bg-white shadow-sm select-none touch-none ${
                      activeTool === 'replace-text' ? 'cursor-default' : 'cursor-crosshair'
                    }`}
                    style={{ width: 'min(100%, 600px)' }}
                  >
                    <img
                      src={pagePreview.dataUrl}
                      alt={`Editable PDF page ${selectedPage}`}
                      draggable={false}
                      className="block h-auto w-full"
                    />

                    {/* Clickable Text Spans in replace-text Mode */}
                    {activeTool === 'replace-text' &&
                      pageTextSpans.map((span) => {
                        const leftPct = (span.xPt / pagePreview.widthPt) * 100;
                        const topPct = (span.yFromTopPt / pagePreview.heightPt) * 100;
                        const widthPct = (span.widthPt / pagePreview.widthPt) * 100;
                        const heightPct = (span.heightPt / pagePreview.heightPt) * 100;
                        return (
                          <button
                            key={span.id}
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectTextSpan(span);
                            }}
                            title={`Edit: ${span.text}`}
                            className="absolute cursor-text border border-dashed border-brand/35 transition hover:border-brand hover:bg-brand/10"
                            style={{
                              left: `${leftPct}%`,
                              top: `${topPct}%`,
                              width: `${widthPct}%`,
                              height: `${heightPct}%`,
                            }}
                          />
                        );
                      })}

                    {/* Live Queued Edit Operations Overlay */}
                    {activePageOps.map((op) => {
                      const leftPct = (op.xPt / pagePreview.widthPt) * 100;
                      const topPct = (op.yFromTopPt / pagePreview.heightPt) * 100;
                      const widthPct = (op.widthPt / pagePreview.widthPt) * 100;
                      const heightPct = (op.heightPt / pagePreview.heightPt) * 100;
                      const isSelected = op.id === selectedOpId;

                      return (
                        <div
                          key={op.id}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedOpId(op.id);
                          }}
                          className={`group absolute cursor-pointer transition ${
                            isSelected
                              ? 'z-20 ring-2 ring-brand'
                              : 'z-10 hover:ring-1 hover:ring-brand/80'
                          }`}
                          style={{
                            left: `${leftPct}%`,
                            top: `${topPct}%`,
                            width: `${widthPct}%`,
                            height: `${heightPct}%`,
                            backgroundColor:
                              op.kind === 'whiteout'
                                ? (op.backgroundColorHex ?? '#ffffff')
                                : op.kind === 'highlight'
                                  ? (op.colorHex ?? '#fde047')
                                  : op.kind === 'replace-text'
                                    ? (op.backgroundColorHex ?? '#ffffff')
                                    : op.kind === 'add-text' && op.backgroundColorHex
                                      ? op.backgroundColorHex
                                      : 'transparent',
                            opacity: op.kind === 'highlight' ? (op.opacity ?? 0.38) : 1,
                          }}
                        >
                          {(op.kind === 'replace-text' || op.kind === 'add-text') && (
                            <div
                              className="h-full w-full overflow-visible whitespace-pre leading-none"
                              style={{
                                color: op.colorHex ?? '#0f172a',
                                fontWeight: op.isBold ? 700 : 400,
                                fontFamily:
                                  op.fontFamily === 'times'
                                    ? 'Georgia, serif'
                                    : op.fontFamily === 'courier'
                                      ? 'monospace'
                                      : 'sans-serif',
                                fontSize: `${Math.max(8, Math.round((op.fontSizePt ?? 12) * 0.85))}px`,
                              }}
                            >
                              {op.text}
                            </div>
                          )}

                          {op.kind === 'stamp' && (
                            <div
                              className="flex h-full w-full items-center justify-center rounded-xs font-extrabold tracking-wide"
                              style={{
                                color: op.colorHex ?? '#00bd00',
                                border:
                                  op.stampPreset === 'check' || op.stampPreset === 'cross'
                                    ? 'none'
                                    : `2px solid ${op.colorHex ?? '#00bd00'}`,
                                backgroundColor:
                                  op.stampPreset === 'check' || op.stampPreset === 'cross'
                                    ? 'transparent'
                                    : 'rgba(255,255,255,0.75)',
                                fontSize:
                                  op.stampPreset === 'check' || op.stampPreset === 'cross'
                                    ? '18px'
                                    : '11px',
                              }}
                            >
                              {op.stampPreset === 'check'
                                ? '✓'
                                : op.stampPreset === 'cross'
                                  ? '✗'
                                  : (op.stampPreset ?? 'APPROVED').toUpperCase()}
                            </div>
                          )}

                          {op.kind === 'image' && imagePreviewUrls.get(op.id) && (
                            <img
                              src={imagePreviewUrls.get(op.id)}
                              alt="Placed asset"
                              draggable={false}
                              className="h-full w-full object-contain"
                            />
                          )}

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteOp(op.id);
                            }}
                            aria-label="Remove edit item"
                            className={`absolute -top-2 -right-2 h-4 w-4 items-center justify-center rounded-full bg-red-600 text-[10px] font-bold text-white shadow pointer-coarse:-top-3 pointer-coarse:-right-3 pointer-coarse:h-7 pointer-coarse:w-7 pointer-coarse:text-sm ${
                              isSelected ? 'flex' : 'hidden group-hover:flex'
                            }`}
                          >
                            ×
                          </button>
                        </div>
                      );
                    })}

                    {/* Drag Selection Marquee */}
                    {dragSel && (
                      <div
                        className="pointer-events-none absolute z-30 border-2 border-dashed border-brand bg-brand/20"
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

          {resultBytes && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-border bg-brand-light p-5">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-brand-dark">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Edited PDF Ready</span>
                </div>
                <p className="mt-1 text-xs text-slate-700">
                  Saved with <strong>{operations.length}</strong> overlay edits (
                  {formatBytes(resultBytes.byteLength)}).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    triggerBlobDownload(
                      resultBytes,
                      deriveOutputFileName(loadedDoc.fileName, 'edited', 'pdf'),
                      'application/pdf',
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover"
                >
                  <Download className="h-4 w-4" />
                  Download Edited PDF
                </button>
                <ShareButton
                  size="md"
                  files={{
                    bytes: resultBytes,
                    fileName: deriveOutputFileName(loadedDoc.fileName, 'edited', 'pdf'),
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
