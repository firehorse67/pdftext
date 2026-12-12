import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  FilePlus2,
  FileText,
  Layers,
  Loader2,
  RotateCcw,
  Scissors,
  Search,
  ShieldCheck,
  Sparkles,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { preparePdfForTools } from '../lib/pdfAccess';
import { extractDocumentLayout } from '../lib/engineClient';
import { buildZipArchive } from '../lib/pdfOrganizeEngine';
import {
  formatBytes,
  renderPdfPagePreview,
  triggerBlobDownload,
  type RenderedPagePreview,
} from '../lib/pdfThumbnails';
import {
  DEFAULT_PDF_TO_TEXT_OPTIONS,
  detectRepeatedMidPageBanners,
  formatExtractedLayout,
  parsePageRange,
  splitExtractedTextIntoChunks,
  type ChunkSplitMode,
  type ExtractedDocumentLayout,
  type PdfToTextOptions,
  type TextExtractionStats,
} from '../lib/pdfToTextEngine';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface LoadedDocument {
  id: string;
  fileName: string;
  fileSizeBytes: number;
  buffer: ArrayBuffer;
  layout: ExtractedDocumentLayout;
}

export function PdfToTextPage() {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [docsQueue, setDocsQueue] = useState<LoadedDocument[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [options, setOptions] = useState<PdfToTextOptions>(DEFAULT_PDF_TO_TEXT_OPTIONS);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<{
    fileIndex: number;
    totalFiles: number;
    fileName: string;
    page: number;
    total: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [manualEditsById, setManualEditsById] = useState<Record<string, string>>({});
  const [textSearch, setTextSearch] = useState('');
  const [fontMode, setFontMode] = useState<'sans' | 'mono'>('sans');
  const [copied, setCopied] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [chunkMode, setChunkMode] = useState<ChunkSplitMode>('headings');
  const [maxTokensPerChunk, setMaxTokensPerChunk] = useState<number>(8000);
  const [showInspector, setShowInspector] = useState(false);
  const [inspectedPage, setInspectedPage] = useState(1);
  const [inspectorPreview, setInspectorPreview] = useState<RenderedPagePreview | null>(null);
  const [isRenderingInspector, setIsRenderingInspector] = useState(false);

  const activeDoc = useMemo(() => {
    if (docsQueue.length === 0) return null;
    return docsQueue.find((d) => d.id === activeDocId) ?? docsQueue[0];
  }, [docsQueue, activeDocId]);

  useEffect(() => {
    if (!activeDoc) {
      setInspectorPreview(null);
      return;
    }
    setInspectedPage((prev) => Math.min(Math.max(1, prev), activeDoc.layout.totalPages));
  }, [activeDoc]);

  useEffect(() => {
    if (!showInspector || !activeDoc) return;
    let cancelled = false;
    setIsRenderingInspector(true);
    renderPdfPagePreview(activeDoc.buffer, inspectedPage, 760)
      .then((rendered) => {
        if (!cancelled) {
          setInspectorPreview(rendered);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to render PDF page preview.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsRenderingInspector(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [showInspector, activeDoc, inspectedPage]);

  const syncInspectorPageFromCursor = (el: HTMLTextAreaElement) => {
    if (!activeDoc) return;
    const cursor = el.selectionStart ?? 0;
    const beforeCursor = el.value.slice(0, cursor);
    const matches = [...beforeCursor.matchAll(/(?:---|<!--)\s*Page\s+(\d+)\s*(?:---|-->)/gi)];
    if (matches.length > 0) {
      const lastPage = Number(matches[matches.length - 1][1]);
      if (lastPage >= 1 && lastPage <= activeDoc.layout.totalPages) {
        setInspectedPage(lastPage);
      }
    }
  };

  const manualText = activeDoc ? (manualEditsById[activeDoc.id] ?? null) : null;

  const formattedResult = useMemo(() => {
    if (!activeDoc) return null;
    return formatExtractedLayout(activeDoc.layout, options);
  }, [activeDoc, options]);

  const detectedBanners = useMemo(() => {
    if (!activeDoc) return [];
    return detectRepeatedMidPageBanners(activeDoc.layout);
  }, [activeDoc]);

  const displayedText = manualText ?? formattedResult?.text ?? '';

  const stats: TextExtractionStats | null = useMemo(() => {
    if (!formattedResult) return null;
    if (manualText === null) return formattedResult.stats;
    const trimmed = manualText.trim();
    const wordCount = trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
    const charCount = trimmed.length;
    const paragraphCount = trimmed ? trimmed.split(/\n\s*\n/).filter(Boolean).length : 0;
    return {
      ...formattedResult.stats,
      paragraphCount,
      wordCount,
      charCount,
      estimatedTokens: charCount > 0 ? Math.ceil(charCount / 4) : 0,
    };
  }, [formattedResult, manualText]);

  const chunks = useMemo(() => {
    if (!activeDoc || !displayedText) return [];
    return splitExtractedTextIntoChunks(displayedText, {
      mode: chunkMode,
      maxTokensPerChunk,
      baseFileName: activeDoc.fileName,
      outputFormat: options.outputFormat,
    });
  }, [activeDoc, displayedText, chunkMode, maxTokensPerChunk, options.outputFormat]);

  const searchMatchCount = useMemo(() => {
    const query = textSearch.trim();
    if (!query || !displayedText) return 0;
    const lowerText = displayedText.toLowerCase();
    const lowerQuery = query.toLowerCase();
    let count = 0;
    let index = 0;
    while ((index = lowerText.indexOf(lowerQuery, index)) !== -1) {
      count++;
      index += lowerQuery.length;
    }
    return count;
  }, [displayedText, textSearch]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const processBatchBuffers = useCallback(
    async (entries: Array<{ fileName: string; fileSizeBytes: number; buffer: ArrayBuffer }>) => {
      if (entries.length === 0) return;
      setIsProcessing(true);
      setError(null);
      setProgress(null);

      const newlyLoaded: LoadedDocument[] = [];
      try {
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          const layout = await extractDocumentLayout(entry.buffer, (page, total) => {
            setProgress({
              fileIndex: i + 1,
              totalFiles: entries.length,
              fileName: entry.fileName,
              page,
              total,
            });
          });
          newlyLoaded.push({
            id: `${entry.fileName}-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
            fileName: entry.fileName,
            fileSizeBytes: entry.fileSizeBytes,
            buffer: entry.buffer,
            layout,
          });
        }

        setDocsQueue((prev) => [...prev, ...newlyLoaded]);
        setActiveDocId((prevId) => prevId ?? newlyLoaded[0]?.id ?? null);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to parse this PDF file in the browser.';
        setError(message);
      } finally {
        setIsProcessing(false);
        setProgress(null);
      }
    },
    [],
  );

  const handleFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      const pdfFiles = Array.from(files).filter(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
      );
      if (pdfFiles.length === 0) {
        setError('Please select one or more valid .pdf files.');
        return;
      }

      const oversized = pdfFiles.find((f) => f.size > 100 * 1024 * 1024);
      if (oversized) {
        setError(`"${oversized.name}" exceeds the 100 MB per-file in-browser processing limit.`);
        return;
      }

      const entries: Array<{ fileName: string; fileSizeBytes: number; buffer: ArrayBuffer }> = [];
      try {
        for (const file of pdfFiles) {
          const { buffer } = await preparePdfForTools(await file.arrayBuffer(), file.name, file);
          entries.push({ fileName: file.name, fileSizeBytes: file.size, buffer });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to open this PDF.');
        return;
      }
      await processBatchBuffers(entries);
    },
    [processBatchBuffers],
  );

  const handleLoadSample = useCallback(async () => {
    setError(null);
    setIsProcessing(true);
    try {
      const bytes = await generateSamplePdfBytes();
      const buffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      await processBatchBuffers([
        {
          fileName: 'q4-strategic-report-sample.pdf',
          fileSizeBytes: bytes.byteLength,
          buffer,
        },
      ]);
    } catch (err) {
      setIsProcessing(false);
      setError(err instanceof Error ? err.message : 'Failed to generate sample PDF.');
    }
  }, [processBatchBuffers]);

  const updateOption = <K extends keyof PdfToTextOptions>(key: K, value: PdfToTextOptions[K]) => {
    if (activeDoc) {
      setManualEditsById((prev) => {
        const next = { ...prev };
        delete next[activeDoc.id];
        return next;
      });
    }
    setOptions((prev) => ({ ...prev, [key]: value }));
  };

  const handleAddCustomPhrase = (phrase: string) => {
    const existing = options.customStripPhrases
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (existing.some((p) => p.toLowerCase() === phrase.toLowerCase())) return;
    const nextValue = [...existing, phrase].join('\n');
    updateOption('customStripPhrases', nextValue);
  };

  const handleCopy = async () => {
    if (!displayedText) return;
    try {
      await navigator.clipboard.writeText(displayedText);
      setCopied(true);
    } catch {
      setError('Clipboard permission was denied by your browser.');
    }
  };

  const ext = options.outputFormat === 'md' ? 'md' : 'txt';
  const mimeType =
    options.outputFormat === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';

  const handleDownloadActive = () => {
    if (!displayedText || !activeDoc) return;
    const baseName = activeDoc.fileName.replace(/\.pdf$/i, '') || 'extracted-text';
    triggerBlobDownload(new TextEncoder().encode(displayedText), `${baseName}.${ext}`, mimeType);
  };

  const handleDownloadChunksZip = () => {
    if (chunks.length === 0 || !activeDoc) return;
    const baseName = activeDoc.fileName.replace(/\.pdf$/i, '') || 'document';
    const encoder = new TextEncoder();
    const zipBytes = buildZipArchive(
      chunks.map((c) => ({ fileName: c.fileName, bytes: encoder.encode(c.content) })),
    );
    triggerBlobDownload(zipBytes, `${baseName}-chunks.zip`, 'application/zip');
  };

  const handleDownloadBatchZip = () => {
    if (docsQueue.length === 0) return;
    const encoder = new TextEncoder();
    const zipEntries = docsQueue.map((doc) => {
      const text = manualEditsById[doc.id] ?? formatExtractedLayout(doc.layout, options).text;
      const base = doc.fileName.replace(/\.pdf$/i, '') || 'document';
      return {
        fileName: `${base}.${ext}`,
        bytes: encoder.encode(text),
      };
    });
    const zipBytes = buildZipArchive(zipEntries);
    triggerBlobDownload(zipBytes, `pdftext-batch-${ext}.zip`, 'application/zip');
  };

  const handleDownloadCombinedCorpus = () => {
    if (docsQueue.length === 0) return;
    const parts = docsQueue.map((doc) => {
      const text = manualEditsById[doc.id] ?? formatExtractedLayout(doc.layout, options).text;
      const header =
        options.outputFormat === 'md' ? `# ${doc.fileName}` : `=== ${doc.fileName} ===`;
      return `${header}\n\n${text}`;
    });
    const combined = parts.join('\n\n---\n\n');
    triggerBlobDownload(new TextEncoder().encode(combined), `combined-corpus.${ext}`, mimeType);
  };

  const handleRemoveQueueDoc = (id: string) => {
    setDocsQueue((prev) => {
      const remaining = prev.filter((d) => d.id !== id);
      if (activeDocId === id) {
        setActiveDocId(remaining[0]?.id ?? null);
      }
      return remaining;
    });
    setManualEditsById((prev) => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
  };

  const handleResetAll = () => {
    setDocsQueue([]);
    setActiveDocId(null);
    setManualEditsById({});
    setError(null);
    setTextSearch('');
    setShowInspector(false);
    setInspectedPage(1);
    setInspectorPreview(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const noPagesMatch =
    activeDoc !== null && parsePageRange(options.pageRange, activeDoc.layout.totalPages).size === 0;

  const looksLikeScannedPdf =
    activeDoc !== null &&
    activeDoc.layout.pages.every((p) => p.items.length === 0) &&
    !isProcessing;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-2 text-xs text-slate-500">
        <Link to="/" className="hover:text-slate-900">
          Home
        </Link>
        <span>/</span>
        <span>Convert</span>
        <span>/</span>
        <span className="font-medium text-slate-800">PDF to Plain Text</span>
      </nav>

      <div className="text-center">
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
          PDF to Plain Text & Wiki Markdown
        </h1>
        <p className="mx-auto mt-2.5 max-w-2xl text-sm text-slate-600 sm:text-base">
          Convert single or batch text-based PDFs into readable plain text or Wiki Markdown tables,
          strip repeating banners, and split large reports into AI-ready chunks.
        </p>
        <div className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-brand-border bg-brand-light px-3.5 py-1 text-xs font-semibold text-brand-dark">
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>In-Browser Processing: Files stay on your device</span>
        </div>
      </div>

      <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
            Workspace
          </span>
          <span className="rounded-full bg-brand-light px-3 py-1 text-xs font-semibold text-brand-dark">
            In-Browser Processing
          </span>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-5 flex items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          className="hidden"
          onChange={(e) => {
            void handleFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {docsQueue.length === 0 ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              void handleFiles(e.dataTransfer.files);
            }}
            className={`rounded-2xl border-2 border-dashed px-6 py-14 text-center transition ${
              isDragging
                ? 'border-brand bg-brand-light/70'
                : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
            }`}
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-light text-brand shadow-2xs">
              <FileText className="h-7 w-7" />
            </div>

            <h2 className="mt-4 text-lg font-bold text-slate-900">
              {isProcessing
                ? progress
                  ? `Extracting ${progress.fileIndex}/${progress.totalFiles}: ${progress.fileName} (page ${progress.page}/${progress.total})...`
                  : 'Reading PDF documents locally...'
                : 'Select or drop one or more PDF files'}
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500 sm:text-sm">
              Reconstructs paragraphs and multi-column tables into clean plain text or Wiki
              Markdown, strips repeating banners, and supports batch .zip exports.
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-hover disabled:opacity-60"
              >
                <Upload className="h-4 w-4" />
                <span>Choose PDF File(s)</span>
              </button>

              <button
                type="button"
                disabled={isProcessing}
                onClick={() => void handleLoadSample()}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-2xs transition hover:border-brand-border hover:text-brand-dark disabled:opacity-60"
              >
                <Sparkles className="h-4 w-4 text-brand" />
                <span>Try with Sample PDF (Text + Bullets + Chart)</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {isProcessing && progress && (
              <div className="rounded-xl border border-brand-border bg-brand-light px-4 py-2.5 text-xs font-semibold text-brand-dark">
                Processing file {progress.fileIndex} of {progress.totalFiles}: {progress.fileName}{' '}
                (page {progress.page} / {progress.total})...
              </div>
            )}

            {/* Batch Queue Strip (Enhancement 4) */}
            {docsQueue.length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-600">
                    <Layers className="h-3.5 w-3.5 text-brand" />
                    Batch Queue ({docsQueue.length}):
                  </span>
                  {docsQueue.map((doc) => {
                    const isActive = activeDoc?.id === doc.id;
                    return (
                      <div
                        key={doc.id}
                        className={`inline-flex items-center gap-1 rounded-lg border text-xs transition ${
                          isActive
                            ? 'border-brand bg-brand-light font-semibold text-brand-dark'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveDocId(doc.id)}
                          className="max-w-44 truncate px-2.5 py-1.5 text-left"
                          title={doc.fileName}
                        >
                          {doc.fileName} ({doc.layout.totalPages}p)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveQueueDoc(doc.id)}
                          aria-label={`Remove ${doc.fileName}`}
                          className="pr-2 text-slate-400 hover:text-rose-600"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadCombinedCorpus}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Combined .{ext}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadBatchZip}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    Batch .zip
                  </button>
                </div>
              </div>
            )}

            {activeDoc && (
              <div className="grid gap-6 lg:grid-cols-12">
                {/* Left Configuration Sidebar */}
                <aside className="min-w-0 space-y-5 lg:col-span-4">
                  {/* File Summary + Add PDFs */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div className="min-w-0">
                      <p
                        className="truncate text-sm font-bold text-slate-900"
                        title={activeDoc.fileName}
                      >
                        {activeDoc.fileName}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {formatBytes(activeDoc.fileSizeBytes)} · {activeDoc.layout.totalPages}{' '}
                        {activeDoc.layout.totalPages === 1 ? 'page' : 'pages'}
                      </p>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-light px-2.5 py-1.5 text-xs font-semibold text-brand-dark hover:bg-brand hover:text-white disabled:opacity-50"
                      >
                        <FilePlus2 className="h-3.5 w-3.5" />
                        <span>Add PDFs</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleResetAll}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Clear All</span>
                      </button>
                    </div>
                  </div>

                  {/* Output Format & Formatting Options */}
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="mb-4">
                      <h2 className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                        Output Format
                      </h2>
                      <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1">
                        <button
                          type="button"
                          onClick={() => updateOption('outputFormat', 'txt')}
                          className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                            options.outputFormat === 'txt'
                              ? 'bg-brand text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Plain Text (.txt)
                        </button>
                        <button
                          type="button"
                          onClick={() => updateOption('outputFormat', 'md')}
                          className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                            options.outputFormat === 'md'
                              ? 'bg-brand text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Wiki Markdown (.md)
                        </button>
                      </div>
                    </div>

                    <h2 className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                      Reconstruction Options
                    </h2>

                    <div className="mt-3 space-y-2.5 text-sm">
                      <OptionCheckbox
                        label="Reconstruct paragraphs"
                        hint="Unwrap hard PDF line breaks with blank lines between paragraphs"
                        checked={options.reconstructParagraphs}
                        onChange={(v) => updateOption('reconstructParagraphs', v)}
                      />
                      <OptionCheckbox
                        label="Preserve bullet points on separate lines"
                        hint="Keep bullets and numbered items on individual lines"
                        checked={options.preserveBulletLists}
                        onChange={(v) => updateOption('preserveBulletLists', v)}
                      />
                      <OptionCheckbox
                        label="Preserve section headings"
                        hint="Separate larger or bold headings with blank lines (## in Markdown)"
                        checked={options.preserveHeadings}
                        onChange={(v) => updateOption('preserveHeadings', v)}
                      />
                      <OptionCheckbox
                        label="Skip chart & graph labels"
                        hint="Filter rotated labels, axis numbers, and figure clutter"
                        checked={options.skipChartsAndFigures}
                        onChange={(v) => updateOption('skipChartsAndFigures', v)}
                      />
                      <OptionCheckbox
                        label="Strip headers, footers & page numbers"
                        hint="Omit repeating top/bottom margin text"
                        checked={options.stripHeadersAndFooters}
                        onChange={(v) => updateOption('stripHeadersAndFooters', v)}
                      />
                      <OptionCheckbox
                        label="Strip repeated mid-page banners"
                        hint="Auto-remove sub-report banners repeating once per page"
                        checked={options.stripRepeatedBanners}
                        onChange={(v) => updateOption('stripRepeatedBanners', v)}
                      />
                      <OptionCheckbox
                        label="De-hyphenate line wraps"
                        hint="Rejoin words split across lines while keeping compound hyphens"
                        checked={options.dehyphenate}
                        onChange={(v) => updateOption('dehyphenate', v)}
                      />
                      <OptionCheckbox
                        label="Insert page break dividers"
                        hint="Add --- Page X --- markers between pages"
                        checked={options.includePageMarkers}
                        onChange={(v) => updateOption('includePageMarkers', v)}
                      />
                    </div>

                    <div className="mt-4 border-t border-slate-100 pt-4">
                      <label
                        htmlFor="page-range-input"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Page Range (optional)
                      </label>
                      <input
                        id="page-range-input"
                        type="text"
                        value={options.pageRange}
                        onChange={(e) => updateOption('pageRange', e.target.value)}
                        placeholder="All pages (e.g. 1-5, 8)"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none"
                      />
                      {noPagesMatch && activeDoc && (
                        <p role="status" className="mt-1.5 text-xs text-amber-700">
                          No pages match. This PDF has {activeDoc.layout.totalPages}{' '}
                          {activeDoc.layout.totalPages === 1 ? 'page' : 'pages'}.
                        </p>
                      )}
                    </div>

                    {/* Custom Boilerplate Strip Phrases (Enhancement 2) */}
                    <div className="mt-4 border-t border-slate-100 pt-4">
                      <label
                        htmlFor="custom-strip-input"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Custom phrases to strip (comma or line separated)
                      </label>
                      <textarea
                        id="custom-strip-input"
                        rows={2}
                        value={options.customStripPhrases}
                        onChange={(e) => updateOption('customStripPhrases', e.target.value)}
                        placeholder="e.g. DRAFT CONFIDENTIAL, Attachment 4.2"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none"
                      />
                      {detectedBanners.length > 0 && (
                        <div className="mt-2">
                          <span className="block text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                            Auto-detected repeating banners:
                          </span>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {detectedBanners.map((banner) => (
                              <button
                                key={banner}
                                type="button"
                                onClick={() => handleAddCustomPhrase(banner)}
                                className="max-w-full truncate rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:border-brand-border hover:bg-brand-light hover:text-brand-dark"
                                title={`Click to also add exact filter: ${banner}`}
                              >
                                {banner}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Extraction Stats */}
                  {stats && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                      <h2 className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                        Document Stats
                      </h2>
                      <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
                        <StatBox
                          label="Pages"
                          value={`${stats.pagesProcessed} / ${stats.totalPages}`}
                        />
                        <StatBox label="Paragraphs" value={stats.paragraphCount.toLocaleString()} />
                        <StatBox label="Words" value={stats.wordCount.toLocaleString()} />
                        <StatBox
                          label="Est. AI Tokens"
                          value={`~${stats.estimatedTokens.toLocaleString()}`}
                        />
                        <StatBox label="Characters" value={stats.charCount.toLocaleString()} />
                        <StatBox
                          label="Noise Stripped"
                          value={stats.strippedItemsCount.toLocaleString()}
                        />
                      </dl>
                    </div>
                  )}

                  {/* Smart Section / AI Token Chunker (Enhancement 3) */}
                  {displayedText && (
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-slate-500 uppercase">
                        <Scissors className="h-3.5 w-3.5 text-brand" />
                        <span>Split for Wiki / AI Chunks</span>
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600">
                            Split By
                          </label>
                          <select
                            value={chunkMode}
                            onChange={(e) => setChunkMode(e.target.value as ChunkSplitMode)}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-800"
                          >
                            <option value="headings">Section Headings</option>
                            <option value="tokens">Token Limit</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600">
                            Max Tokens
                          </label>
                          <select
                            value={maxTokensPerChunk}
                            onChange={(e) => setMaxTokensPerChunk(Number(e.target.value))}
                            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-800"
                          >
                            <option value={4000}>4,000 tokens</option>
                            <option value={8000}>8,000 tokens</option>
                            <option value={16000}>16,000 tokens</option>
                            <option value={32000}>32,000 tokens</option>
                          </select>
                        </div>
                      </div>

                      {chunks.length > 0 && (
                        <ul className="mt-3 max-h-32 space-y-1 overflow-y-auto rounded-lg border border-slate-100 bg-slate-50 p-2 text-[11px] text-slate-600">
                          {chunks.map((c) => (
                            <li key={c.index} className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-slate-800">
                                {String(c.index).padStart(2, '0')}. {c.title}
                              </span>
                              <span className="shrink-0 font-mono text-[10px] text-slate-500">
                                ~{c.estimatedTokens.toLocaleString()} tok
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}

                      <button
                        type="button"
                        disabled={chunks.length === 0}
                        onClick={handleDownloadChunksZip}
                        className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-brand-border bg-brand-light px-3 py-2 text-xs font-semibold text-brand-dark transition hover:bg-brand hover:text-white disabled:opacity-50"
                      >
                        <Archive className="h-3.5 w-3.5" />
                        <span>Download {chunks.length} Chunks (.zip)</span>
                      </button>
                    </div>
                  )}
                </aside>

                {/* Right Output & Toolbar */}
                <section className="flex min-w-0 flex-col lg:col-span-8">
                  {looksLikeScannedPdf && (
                    <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                      <strong>No embedded text layer detected.</strong> This PDF appears to contain
                      scanned page images rather than selectable text. Use the{' '}
                      <Link to="/ocr-pdf" className="font-bold underline">
                        OCR PDF
                      </Link>{' '}
                      tool to recognize scanned pages.
                    </div>
                  )}

                  {/* Reader Toolbar */}
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-2.5">
                    <div className="relative min-w-48 flex-1">
                      <Search
                        className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={textSearch}
                        onChange={(e) => setTextSearch(e.target.value)}
                        placeholder="Find in extracted text..."
                        aria-label="Find in extracted text"
                        className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pr-20 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-brand focus:outline-none"
                      />
                      {textSearch.trim() && (
                        <span className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[11px] font-semibold text-slate-500">
                          {searchMatchCount} {searchMatchCount === 1 ? 'match' : 'matches'}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowInspector((prev) => !prev)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                          showInspector
                            ? 'border-brand-border bg-brand-light text-brand-dark'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                        title="Toggle side-by-side PDF page preview inspector"
                      >
                        <Columns2 className="h-3.5 w-3.5" />
                        <span>Side-by-Side</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setFontMode((prev) => (prev === 'sans' ? 'mono' : 'sans'))}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        title="Toggle Sans / Monospace font"
                      >
                        <Type className="h-3.5 w-3.5" />
                        <span>{fontMode === 'sans' ? 'Sans' : 'Mono'}</span>
                      </button>

                      {manualText !== null && (
                        <button
                          type="button"
                          onClick={() =>
                            setManualEditsById((prev) => {
                              const next = { ...prev };
                              delete next[activeDoc.id];
                              return next;
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Reset edits</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleCopy()}
                        disabled={!displayedText}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                      >
                        {copied ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-brand" />
                            <span className="text-brand-dark">Copied!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleDownloadActive}
                        disabled={!displayedText}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-brand-hover disabled:opacity-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download .{ext}</span>
                      </button>
                      <ShareButton
                        disabled={!displayedText}
                        files={{
                          bytes: () => new TextEncoder().encode(displayedText),
                          fileName: `${activeDoc?.fileName.replace(/\.pdf$/i, '') || 'extracted-text'}.${ext}`,
                          mimeType: 'text/plain',
                        }}
                      />
                    </div>
                  </div>

                  <div
                    className={
                      showInspector ? 'grid flex-1 gap-3 lg:grid-cols-2' : 'flex flex-1 flex-col'
                    }
                  >
                    <textarea
                      aria-label="Extracted document output"
                      value={displayedText}
                      onChange={(e) => {
                        const val = e.target.value;
                        setManualEditsById((prev) => ({ ...prev, [activeDoc.id]: val }));
                      }}
                      onClick={(e) => syncInspectorPageFromCursor(e.currentTarget)}
                      onKeyUp={(e) => syncInspectorPageFromCursor(e.currentTarget)}
                      rows={24}
                      spellCheck={false}
                      className={`min-h-[540px] w-full flex-1 rounded-xl border border-slate-200 bg-white p-5 text-sm leading-relaxed text-slate-800 focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none ${
                        fontMode === 'mono' || options.outputFormat === 'md'
                          ? 'font-mono text-[13px]'
                          : 'font-sans'
                      }`}
                    />

                    {showInspector && activeDoc && (
                      <div className="flex min-h-[540px] flex-col rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInspectedPage((p) => Math.max(1, p - 1))}
                              disabled={inspectedPage <= 1 || isRenderingInspector}
                              aria-label="Previous inspected page"
                              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                            >
                              <ChevronLeft className="h-3.5 w-3.5" />
                            </button>
                            <span className="min-w-20 text-center text-xs font-semibold text-slate-700">
                              Page {inspectedPage} / {activeDoc.layout.totalPages}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setInspectedPage((p) =>
                                  Math.min(activeDoc.layout.totalPages, p + 1),
                                )
                              }
                              disabled={
                                inspectedPage >= activeDoc.layout.totalPages || isRenderingInspector
                              }
                              aria-label="Next inspected page"
                              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                            >
                              <ChevronRight className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              updateOption(
                                'pageRange',
                                options.pageRange.trim() === String(inspectedPage)
                                  ? ''
                                  : String(inspectedPage),
                              )
                            }
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                              options.pageRange.trim() === String(inspectedPage)
                                ? 'border-brand bg-brand text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {options.pageRange.trim() === String(inspectedPage)
                              ? 'Show All Pages'
                              : `Filter to Page ${inspectedPage}`}
                          </button>
                        </div>

                        <div className="relative flex flex-1 items-center justify-center overflow-auto rounded-lg border border-slate-200 bg-white p-2">
                          {isRenderingInspector && (
                            <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/75 backdrop-blur-[1px]">
                              <Loader2 className="h-6 w-6 animate-spin text-brand" />
                            </div>
                          )}
                          {inspectorPreview ? (
                            <img
                              src={inspectorPreview.dataUrl}
                              alt={`${activeDoc.fileName} page ${inspectorPreview.pageNumber}`}
                              className="max-h-[500px] w-auto rounded-sm object-contain shadow-xs"
                            />
                          ) : (
                            <span className="text-xs text-slate-400">
                              Rendering page preview...
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              </div>
            )}
          </div>
        )}
      </div>

      {/* How It Works */}
      <section className="mt-14">
        <h2 className="text-center text-2xl font-extrabold text-slate-900">
          How It Works in Simple Steps
        </h2>
        <div className="mt-6 grid gap-5 sm:grid-cols-3">
          <StepCard
            step="1"
            title="Select Single or Batch PDFs"
            description="Open one 400+ page report or drop an entire batch folder directly into browser memory."
          />
          <StepCard
            step="2"
            title="Tune Format & Strip Banners"
            description="Switch between Plain Text (.txt) and Wiki Markdown (.md) tables, and strip repeating page banners."
          />
          <StepCard
            step="3"
            title="Export Corpus or Chunks"
            description="Download clean text, batch .zip bundles, or chapter-split AI/Wiki chunks ready for search."
          />
        </div>
      </section>
    </div>
  );
}

function OptionCheckbox({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-brand text-brand focus:ring-brand"
      />
      <span>
        <span className="block text-xs font-semibold text-slate-800">{label}</span>
        <span className="block text-[11px] leading-snug text-slate-500">{hint}</span>
      </span>
    </label>
  );
}

function StatBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
      <dt className="text-[11px] text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm font-bold text-slate-900">{value}</dd>
    </div>
  );
}

function StepCard({
  step,
  title,
  description,
}: {
  step: string;
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xs">
      <span className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-brand-light text-sm font-bold text-brand-dark ring-1 ring-brand-border">
        {step}
      </span>
      <h3 className="mt-3 text-sm font-bold text-slate-900">{title}</h3>
      <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{description}</p>
    </div>
  );
}
