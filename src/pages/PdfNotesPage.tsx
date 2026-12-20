import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  List,
  Loader2,
  MessageSquarePlus,
  MessageSquareText,
  MousePointer,
  PanelLeft,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  ScrollText,
  Search,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { OrganizeToolShell, PdfDropzone } from '../components/OrganizeToolShell';
import { preparePdfForTools } from '../lib/pdfAccess';
import { extractDocumentLayout, extractPdfNotes, savePdfWithNotes } from '../lib/engineClient';
import { formatPdfNotesDigest, type PdfNoteItem } from '../lib/pdfSuiteEngine';
import { type ExtractedDocumentLayout, type ExtractedPageLayout } from '../lib/pdfToTextEngine';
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
import { useUnsavedWarning } from '../lib/useUnsavedWarning';
import { analyticsLoaded, viewerTitle } from '../lib/viewerTitle';
import { ShareButton } from '../components/ShareButton';

type ViewerMode = 'read' | 'add-note';
type LayoutMode = 'single' | 'continuous';

interface LoadedViewerDoc {
  fileName: string;
  fileSizeBytes: number;
  buffer: ArrayBuffer;
  layout: ExtractedDocumentLayout;
}

interface LaunchFileHandle {
  getFile?: () => Promise<File>;
}

interface WindowWithLaunchQueue extends Window {
  launchQueue?: {
    setConsumer: (consumer: (params: { files?: LaunchFileHandle[] }) => void) => void;
  };
}

const ZOOM_LEVELS = [75, 100, 125, 150, 175];
const NOTE_SWATCHES = [
  { hex: '#aaff7f', label: 'Soft Green' },
  { hex: '#fef08a', label: 'Soft Yellow' },
  { hex: '#fecaca', label: 'Soft Coral' },
  { hex: '#cbd5e1', label: 'Soft Slate' },
];

function isLightHex(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  return r * 0.299 + g * 0.587 + b * 0.114 > 0.6;
}

export function PdfNotesPage() {
  const authorInputRef = useRef<HTMLTextAreaElement>(null);
  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const [loadedDoc, setLoadedDoc] = useState<LoadedViewerDoc | null>(null);
  const [selectedPage, setSelectedPage] = useState(1);
  const [singlePreview, setSinglePreview] = useState<RenderedPagePreview | null>(null);
  const [isLoadingDoc, setIsLoadingDoc] = useState(false);
  const [isRenderingPage, setIsRenderingPage] = useState(false);

  const [viewerMode, setViewerMode] = useState<ViewerMode>('read');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('continuous');
  const [zoomPct, setZoomPct] = useState(100);
  const [showThumbnails, setShowThumbnails] = useState(false);
  const [showNotesPanel, setShowNotesPanel] = useState(() => {
    try {
      return localStorage.getItem('pdftext_notes_sidebar_open') !== '0';
    } catch {
      return true;
    }
  });
  const [thumbnails, setThumbnails] = useState<PdfPageThumbnail[]>([]);
  const [isLoadingThumbs, setIsLoadingThumbs] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');

  const [notes, setNotes] = useState<PdfNoteItem[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [defaultAuthor, setDefaultAuthor] = useState(() => {
    try {
      return localStorage.getItem('pdftext_note_author') || 'Reader';
    } catch {
      return 'Reader';
    }
  });
  const [defaultColorHex, setDefaultColorHex] = useState('#aaff7f');
  const [burnBadges, setBurnBadges] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [resultBytes, setResultBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasUnsavedNotes, setHasUnsavedNotes] = useState(false);
  const confirmDiscard = useUnsavedWarning(hasUnsavedNotes);

  useEffect(() => {
    try {
      localStorage.setItem('pdftext_notes_sidebar_open', showNotesPanel ? '1' : '0');
    } catch {
      // Ignore storage quota errors
    }
  }, [showNotesPanel]);

  useEffect(() => {
    try {
      localStorage.setItem('pdftext_note_author', defaultAuthor);
    } catch {
      // Ignore storage quota errors
    }
  }, [defaultAuthor]);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = viewerTitle(loadedDoc?.fileName, analyticsLoaded());
    return () => {
      document.title = prevTitle;
    };
  }, [loadedDoc]);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setResultBytes(null);
    setIsLoadingDoc(true);
    setSelectedNoteId(null);
    setThumbnails([]);
    setSearchQuery('');
    try {
      const [layout, extractedNotes] = await Promise.all([
        extractDocumentLayout(buffer),
        extractPdfNotes(buffer),
      ]);
      setLoadedDoc({
        fileName,
        fileSizeBytes: buffer.byteLength,
        buffer,
        layout,
      });
      setThumbnails([]);
      setNotes(extractedNotes);
      setHasUnsavedNotes(false);
      setSelectedPage(1);
      if (extractedNotes.length > 0) {
        setSelectedNoteId(extractedNotes[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open this PDF file.');
    } finally {
      setIsLoadingDoc(false);
    }
  }, []);

  // Auto-open a PDF staged by the desktop launcher (`?open=/__open__/<token>.pdf&name=...`) or passed via the PWA launchQueue
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const openUrl = params.get('open');
    const openName = params.get('name');

    // Only accept files the desktop launcher staged on this origin, never an arbitrary URL.
    if (openUrl && !/^\/__open__\/[A-Za-z0-9_-]+\.pdf$/.test(openUrl)) {
      setError(
        'Ignored an invalid file link. Open the PDF from your file manager or with Select PDF File.',
      );
      window.history.replaceState({}, '', '/pdf-notes');
    } else if (openUrl) {
      let cancelled = false;
      setIsLoadingDoc(true);
      void fetch(openUrl, { cache: 'no-store' })
        .then(async (res) => {
          if (!res.ok) {
            throw new Error(`Could not load PDF from launcher (HTTP ${res.status}).`);
          }
          const name = openName || 'document.pdf';
          const blob = await res.blob();
          const { buffer: buf } = await preparePdfForTools(await blob.arrayBuffer(), name, blob);
          if (!cancelled) {
            await loadBuffer(name, buf);
            window.history.replaceState({}, '', '/pdf-notes');
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setIsLoadingDoc(false);
            setError(
              err instanceof Error ? err.message : 'Failed to open PDF from system launcher.',
            );
          }
        });
      return () => {
        cancelled = true;
      };
    }

    const win = window as unknown as WindowWithLaunchQueue;
    if (win.launchQueue?.setConsumer) {
      win.launchQueue.setConsumer((launchParams) => {
        const handle = launchParams.files?.[0];
        if (!handle?.getFile || !confirmDiscard()) return;
        void handle
          .getFile()
          .then(async (file) => {
            const { buffer } = await preparePdfForTools(await file.arrayBuffer(), file.name, file);
            await loadBuffer(file.name, buffer);
          })
          .catch((err) => {
            setError(err instanceof Error ? err.message : 'Unable to open this PDF.');
          });
      });
    }
  }, [loadBuffer, confirmDiscard]);

  useEffect(() => {
    if (!loadedDoc || layoutMode !== 'single') {
      setSinglePreview(null);
      return;
    }
    let cancelled = false;
    setIsRenderingPage(true);
    const renderWidth = Math.round((showNotesPanel ? 760 : 1040) * (zoomPct / 100));
    void renderPdfPagePreview(loadedDoc.buffer, selectedPage, renderWidth)
      .then((preview) => {
        if (!cancelled) setSinglePreview(preview);
      })
      .catch(() => {
        if (!cancelled) setSinglePreview(null);
      })
      .finally(() => {
        if (!cancelled) setIsRenderingPage(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadedDoc, selectedPage, layoutMode, zoomPct, showNotesPanel]);

  useEffect(() => {
    if (!loadedDoc || !showThumbnails || thumbnails.length > 0) return;
    let cancelled = false;
    setIsLoadingThumbs(true);
    void renderPdfThumbnails(loadedDoc.buffer, 60)
      .then((thumbs) => {
        if (!cancelled) setThumbnails(thumbs);
      })
      .catch(() => {
        // Non-fatal thumbnail error
      })
      .finally(() => {
        if (!cancelled) setIsLoadingThumbs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadedDoc, showThumbnails, thumbnails.length]);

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

  const sortedNotes = useMemo(
    () => notes.slice().sort((a, b) => a.pageNumber - b.pageNumber || a.yFromTopPt - b.yFromTopPt),
    [notes],
  );

  const noteNumberById = useMemo(() => {
    const map = new Map<string, number>();
    sortedNotes.forEach((n, idx) => map.set(n.id, idx + 1));
    return map;
  }, [sortedNotes]);

  const selectedNote = useMemo(
    () => notes.find((n) => n.id === selectedNoteId) ?? null,
    [notes, selectedNoteId],
  );

  const searchHits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !loadedDoc) return [];
    const hits: Array<{ pageNumber: number; count: number }> = [];
    for (const p of loadedDoc.layout.pages) {
      const fullText = p.items
        .map((it) => it.str)
        .join(' ')
        .toLowerCase();
      if (!fullText.includes(q)) continue;
      let count = 0;
      let pos = 0;
      while ((pos = fullText.indexOf(q, pos)) !== -1) {
        count += 1;
        pos += q.length;
      }
      hits.push({ pageNumber: p.pageNumber, count });
    }
    return hits;
  }, [loadedDoc, searchQuery]);

  const jumpToPage = useCallback(
    (pageNumber: number) => {
      if (!loadedDoc) return;
      const safe = Math.min(loadedDoc.layout.totalPages, Math.max(1, pageNumber));
      setSelectedPage(safe);
      if (layoutMode === 'continuous') {
        setTimeout(() => {
          pageRefs.current[safe]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 30);
      }
    },
    [loadedDoc, layoutMode],
  );

  const addNoteAtPagePoint = useCallback(
    (pageNumber: number, xPt: number, yFromTopPt: number) => {
      const newNote: PdfNoteItem = {
        id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        pageNumber,
        xPt: Math.round(xPt),
        yFromTopPt: Math.round(yFromTopPt),
        author: defaultAuthor.trim() || 'Reader',
        title: `Note on Page ${pageNumber}`,
        contents: '',
        colorHex: defaultColorHex,
        createdAt: new Date().toISOString(),
      };
      setNotes((prev) => [...prev, newNote]);
      setHasUnsavedNotes(true);
      setSelectedNoteId(newNote.id);
      setShowNotesPanel(true);
      setResultBytes(null);
      setTimeout(() => authorInputRef.current?.focus(), 0);
    },
    [defaultAuthor, defaultColorHex],
  );

  const updateNote = useCallback((id: string, patch: Partial<PdfNoteItem>) => {
    setResultBytes(null);
    setHasUnsavedNotes(true);
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  }, []);

  const deleteNote = useCallback((id: string) => {
    setResultBytes(null);
    setHasUnsavedNotes(true);
    setNotes((prev) => prev.filter((n) => n.id !== id));
    setSelectedNoteId((curr) => (curr === id ? null : curr));
  }, []);

  const handleSavePdf = async () => {
    if (!loadedDoc) return;
    setError(null);
    setIsSaving(true);
    try {
      const outBytes = await savePdfWithNotes(loadedDoc.buffer, {
        notes,
        replaceExistingNotes: true,
        burnVisiblePinBadges: burnBadges,
      });
      setResultBytes(outBytes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save PDF with notes.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportDigest = (fmt: 'md' | 'txt') => {
    if (!loadedDoc) return;
    const text = formatPdfNotesDigest(loadedDoc.fileName, notes, fmt);
    const outName = deriveOutputFileName(loadedDoc.fileName, 'notes', fmt);
    triggerBlobDownload(
      new TextEncoder().encode(text),
      outName,
      fmt === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8',
    );
  };

  const stageWidthPx = Math.round((showNotesPanel ? 620 : 880) * (zoomPct / 100));
  const gridColsClass = showThumbnails
    ? showNotesPanel
      ? 'lg:grid-cols-[170px_minmax(0,1fr)_330px]'
      : 'lg:grid-cols-[170px_minmax(0,1fr)]'
    : showNotesPanel
      ? 'lg:grid-cols-[minmax(0,1fr)_340px]'
      : 'grid-cols-1';

  return (
    <OrganizeToolShell
      title="PDF Viewer & Notes"
      description="Read PDFs in continuous or single-page view, drop sticky notes stored as standard PDF annotations readable in other PDF apps, and export Markdown note digests."
      iconName="MessageSquareText"
      categoryLabel="Organize"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
    >
      {!loadedDoc && !isLoadingDoc && (
        <PdfDropzone
          iconName="MessageSquareText"
          heading="Drop a PDF to read, search, or attach sticky notes"
          hint="Reads existing PDF comments and saves standard PDF sticky-note annotations locally in browser memory."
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
            Loading PDF viewer &amp; extracting annotations...
          </p>
        </div>
      )}

      {loadedDoc && !isLoadingDoc && (
        <div className="space-y-4">
          {/* Top Viewer Control Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div>
                <div className="text-sm font-bold text-slate-900">{loadedDoc.fileName}</div>
                <div className="text-[11px] text-slate-500">
                  {loadedDoc.layout.totalPages} pages • {formatBytes(loadedDoc.fileSizeBytes)} •{' '}
                  {notes.length} {notes.length === 1 ? 'note' : 'notes'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Mode Toggle */}
              <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => setViewerMode('read')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                    viewerMode === 'read'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <MousePointer className="h-3.5 w-3.5" />
                  Read
                </button>
                <button
                  type="button"
                  onClick={() => setViewerMode('add-note')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                    viewerMode === 'add-note'
                      ? 'bg-brand text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  Add Note
                </button>
              </div>

              {/* Layout Toggle */}
              <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => setLayoutMode('continuous')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                    layoutMode === 'continuous'
                      ? 'bg-brand-light text-brand-dark'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ScrollText className="h-3.5 w-3.5" />
                  Scroll
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutMode('single')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                    layoutMode === 'single'
                      ? 'bg-brand-light text-brand-dark'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Single
                </button>
              </div>

              {/* Thumbnails Toggle */}
              <button
                type="button"
                onClick={() => setShowThumbnails((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                  showThumbnails
                    ? 'border-brand-border bg-brand-light text-brand-dark'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <PanelLeft className="h-3.5 w-3.5" />
                Pages
              </button>

              {/* Notes Sidebar Toggle */}
              <button
                type="button"
                onClick={() => setShowNotesPanel((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                  showNotesPanel
                    ? 'border-brand-border bg-brand-light text-brand-dark'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {showNotesPanel ? (
                  <>
                    <PanelRightClose className="h-3.5 w-3.5" />
                    Hide Sidebar
                  </>
                ) : (
                  <>
                    <PanelRightOpen className="h-3.5 w-3.5" />
                    Notes ({notes.length})
                  </>
                )}
              </button>

              {/* Zoom */}
              <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => {
                    const idx = ZOOM_LEVELS.indexOf(zoomPct);
                    if (idx > 0) setZoomPct(ZOOM_LEVELS[idx - 1]);
                  }}
                  disabled={zoomPct <= ZOOM_LEVELS[0]}
                  aria-label="Zoom out"
                  className="rounded p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-11 text-center text-xs font-semibold text-slate-700">
                  {zoomPct}%
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const idx = ZOOM_LEVELS.indexOf(zoomPct);
                    if (idx < ZOOM_LEVELS.length - 1) setZoomPct(ZOOM_LEVELS[idx + 1]);
                  }}
                  disabled={zoomPct >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
                  aria-label="Zoom in"
                  className="rounded p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (!confirmDiscard()) return;
                  setHasUnsavedNotes(false);
                  setLoadedDoc(null);
                  setNotes([]);
                  setSelectedNoteId(null);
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

          {/* Search & Page Jump Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2">
            <div className="relative min-w-52 flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Find text across pages..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50/60 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-brand focus:bg-white focus:outline-none"
              />
            </div>

            {searchHits.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 text-[11px]">
                <span className="font-semibold text-slate-500">Matches:</span>
                {searchHits.slice(0, 8).map((hit) => (
                  <button
                    key={hit.pageNumber}
                    type="button"
                    onClick={() => jumpToPage(hit.pageNumber)}
                    className={`rounded-full border px-2 py-0.5 font-semibold transition ${
                      selectedPage === hit.pageNumber
                        ? 'border-brand bg-brand text-white'
                        : 'border-brand-border bg-brand-light text-brand-dark hover:bg-brand hover:text-white'
                    }`}
                  >
                    p.{hit.pageNumber} ({hit.count})
                  </button>
                ))}
                {searchHits.length > 8 && (
                  <span className="text-slate-400">+{searchHits.length - 8} pages</span>
                )}
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={selectedPage <= 1}
                onClick={() => jumpToPage(selectedPage - 1)}
                className="rounded-lg border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <select
                aria-label="Jump to page"
                value={selectedPage}
                onChange={(e) => jumpToPage(Number(e.target.value))}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700"
              >
                {loadedDoc.layout.pages.map((p) => (
                  <option key={p.pageNumber} value={p.pageNumber}>
                    Page {p.pageNumber} of {loadedDoc.layout.totalPages}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={selectedPage >= loadedDoc.layout.totalPages}
                onClick={() => jumpToPage(selectedPage + 1)}
                className="rounded-lg border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                aria-label="Next page"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Main Workspace Grid */}
          <div className={`grid gap-5 ${gridColsClass}`}>
            {/* Optional Thumbnails Rail */}
            {showThumbnails && (
              <aside className="max-h-[760px] space-y-2 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <div className="px-1 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                  Pages
                </div>
                {isLoadingThumbs && thumbnails.length === 0 ? (
                  <div className="flex items-center justify-center py-8 text-xs text-slate-400">
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin text-brand" />
                    Loading...
                  </div>
                ) : (
                  (thumbnails.length > 0
                    ? thumbnails
                    : loadedDoc.layout.pages.map((p) => ({
                        pageNumber: p.pageNumber,
                        dataUrl: '',
                        width: p.width,
                        height: p.height,
                      }))
                  ).map((thumb) => {
                    const pageNoteCount = notes.filter(
                      (n) => n.pageNumber === thumb.pageNumber,
                    ).length;
                    const active = selectedPage === thumb.pageNumber;
                    return (
                      <button
                        key={thumb.pageNumber}
                        type="button"
                        onClick={() => jumpToPage(thumb.pageNumber)}
                        className={`w-full rounded-lg border p-1.5 text-center transition ${
                          active
                            ? 'border-brand bg-brand-light/50 ring-1 ring-brand'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        {thumb.dataUrl ? (
                          <img
                            src={thumb.dataUrl}
                            alt={`Page ${thumb.pageNumber}`}
                            className="mx-auto h-auto max-h-28 w-auto rounded-xs border border-slate-100"
                          />
                        ) : (
                          <div className="flex h-20 items-center justify-center bg-slate-100 text-[11px] font-semibold text-slate-400">
                            Page {thumb.pageNumber}
                          </div>
                        )}
                        <div className="mt-1 flex items-center justify-between px-1 text-[11px] font-semibold text-slate-700">
                          <span>Page {thumb.pageNumber}</span>
                          {pageNoteCount > 0 && (
                            <span className="rounded-full bg-brand px-1.5 py-0.2 text-[10px] text-white">
                              {pageNoteCount}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </aside>
            )}

            {/* Document Stage */}
            <div className="max-h-[780px] overflow-auto rounded-xl border border-slate-200 bg-slate-100 p-4">
              {!showNotesPanel && (
                <div className="sticky top-0 z-30 mb-3 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setViewerMode('add-note');
                      setShowNotesPanel(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-brand-border bg-white/95 px-2.5 py-1.5 text-xs font-semibold text-brand-dark shadow-xs backdrop-blur-xs hover:bg-brand-light"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    Add Note
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNotesPanel(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-xs backdrop-blur-xs hover:bg-slate-50"
                  >
                    <PanelRightOpen className="h-3.5 w-3.5 text-brand" />
                    Show Notes ({notes.length})
                  </button>
                </div>
              )}

              {viewerMode === 'add-note' && (
                <div className="mb-3 rounded-lg border border-brand-border bg-brand-light px-3 py-2 text-xs font-medium text-brand-dark">
                  Click anywhere on a PDF page below to drop a sticky note pin.
                </div>
              )}

              {layoutMode === 'single' ? (
                <div className="flex justify-center">
                  {isRenderingPage || !singlePreview ? (
                    <div className="flex h-96 items-center justify-center text-xs font-semibold text-slate-500">
                      <Loader2 className="mr-2 h-5 w-5 animate-spin text-brand" />
                      Rendering page {selectedPage}...
                    </div>
                  ) : (
                    <InteractiveViewerPage
                      pageNumber={selectedPage}
                      widthPt={singlePreview.widthPt}
                      heightPt={singlePreview.heightPt}
                      dataUrl={singlePreview.dataUrl}
                      stageWidthPx={stageWidthPx}
                      viewerMode={viewerMode}
                      pageNotes={notes.filter((n) => n.pageNumber === selectedPage)}
                      noteNumberById={noteNumberById}
                      selectedNoteId={selectedNoteId}
                      onSelectNote={(id) => {
                        setSelectedNoteId(id);
                        setShowNotesPanel(true);
                      }}
                      onAddNote={(xPt, yFromTopPt) =>
                        addNoteAtPagePoint(selectedPage, xPt, yFromTopPt)
                      }
                    />
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center gap-4">
                  {loadedDoc.layout.pages.map((pageMeta) => (
                    <ContinuousPageCard
                      key={pageMeta.pageNumber}
                      buffer={loadedDoc.buffer}
                      pageMeta={pageMeta}
                      zoomPct={zoomPct}
                      stageWidthPx={stageWidthPx}
                      showNotesPanel={showNotesPanel}
                      viewerMode={viewerMode}
                      pageNotes={notes.filter((n) => n.pageNumber === pageMeta.pageNumber)}
                      noteNumberById={noteNumberById}
                      selectedNoteId={selectedNoteId}
                      setRef={(el) => {
                        pageRefs.current[pageMeta.pageNumber] = el;
                      }}
                      onSelectNote={(id) => {
                        setSelectedNoteId(id);
                        setShowNotesPanel(true);
                      }}
                      onAddNote={(xPt, yFromTopPt) =>
                        addNoteAtPagePoint(pageMeta.pageNumber, xPt, yFromTopPt)
                      }
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Right Sticky Notes Panel & Export */}
            {showNotesPanel && (
              <aside className="flex max-h-[780px] flex-col gap-3">
                {/* New Note Settings */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                      Note Settings
                    </span>
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1.5">
                        {NOTE_SWATCHES.map((s) => (
                          <button
                            key={s.hex}
                            type="button"
                            onClick={() => setDefaultColorHex(s.hex)}
                            aria-label={`${s.label} pin color`}
                            className={`h-5 w-5 rounded-full border-2 ${
                              defaultColorHex === s.hex
                                ? 'border-slate-900 scale-110'
                                : 'border-slate-300 shadow-xs'
                            }`}
                            style={{ backgroundColor: s.hex }}
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowNotesPanel(false)}
                        title="Collapse notes sidebar to view full width"
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                      >
                        <PanelRightClose className="h-3.5 w-3.5" />
                        Hide
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={defaultAuthor}
                    onChange={(e) => setDefaultAuthor(e.target.value)}
                    placeholder="Default Author (e.g. Reader)"
                    aria-label="Default note author"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-brand focus:outline-none"
                  />
                </div>

                {/* Active Note Editor */}
                {selectedNote?.markupType && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
                    <div className="font-bold text-slate-900">
                      Note #{noteNumberById.get(selectedNote.id) ?? 1} • Page{' '}
                      {selectedNote.pageNumber} • {selectedNote.author}
                    </div>
                    <p className="leading-relaxed whitespace-pre-wrap">{selectedNote.contents}</p>
                    <p className="text-[11px] text-slate-500">
                      This comment belongs to other markup in the PDF, such as a highlight, so it
                      can&apos;t be changed here. Saving keeps it as it is.
                    </p>
                  </div>
                )}
                {selectedNote && !selectedNote.markupType && (
                  <div className="space-y-2.5 rounded-xl border border-brand-border bg-brand-light/40 p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-brand-dark">
                        Note #{noteNumberById.get(selectedNote.id) ?? 1} • Page{' '}
                        {selectedNote.pageNumber}
                      </span>
                      <button
                        type="button"
                        onClick={() => deleteNote(selectedNote.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>
                    </div>

                    <input
                      type="text"
                      value={selectedNote.title}
                      onChange={(e) => updateNote(selectedNote.id, { title: e.target.value })}
                      placeholder="Note subject / title"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-brand focus:outline-none"
                    />

                    <textarea
                      ref={authorInputRef}
                      rows={3}
                      value={selectedNote.contents}
                      onChange={(e) => updateNote(selectedNote.id, { contents: e.target.value })}
                      placeholder="Write your comment here... Saved inside standard PDF annotations."
                      className="w-full rounded-lg border border-slate-200 bg-white p-2 text-xs leading-relaxed text-slate-900 focus:border-brand focus:outline-none"
                    />

                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="text"
                        value={selectedNote.author}
                        onChange={(e) => updateNote(selectedNote.id, { author: e.target.value })}
                        placeholder="Author"
                        className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700"
                      />
                      <div className="flex items-center gap-1">
                        {NOTE_SWATCHES.map((s) => (
                          <button
                            key={s.hex}
                            type="button"
                            onClick={() => updateNote(selectedNote.id, { colorHex: s.hex })}
                            className={`h-4 w-4 rounded-full border ${
                              selectedNote.colorHex === s.hex
                                ? 'border-slate-900'
                                : 'border-slate-200'
                            }`}
                            style={{ backgroundColor: s.hex }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Notes List */}
                <div className="flex min-h-40 flex-1 flex-col rounded-xl border border-slate-200 bg-white p-3">
                  <div className="mb-2 flex items-center justify-between text-xs font-bold tracking-wider text-slate-500 uppercase">
                    <span className="inline-flex items-center gap-1.5">
                      <List className="h-3.5 w-3.5 text-brand" />
                      All Notes ({sortedNotes.length})
                    </span>
                    {viewerMode !== 'add-note' && (
                      <button
                        type="button"
                        onClick={() => setViewerMode('add-note')}
                        className="text-[11px] font-semibold text-brand-dark hover:underline"
                      >
                        + Add Note
                      </button>
                    )}
                  </div>

                  {sortedNotes.length === 0 ? (
                    <div className="flex flex-1 flex-col items-center justify-center py-6 text-center text-xs text-slate-400">
                      <MessageSquareText className="mb-1.5 h-6 w-6 text-slate-300" />
                      Switch to <strong>Add Note</strong> mode and click any page to leave a
                      comment.
                    </div>
                  ) : (
                    <ul className="space-y-2 overflow-y-auto pr-1">
                      {sortedNotes.map((note, idx) => {
                        const active = note.id === selectedNoteId;
                        return (
                          <li key={note.id}>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedNoteId(note.id);
                                jumpToPage(note.pageNumber);
                              }}
                              className={`w-full rounded-lg border p-2.5 text-left transition ${
                                active
                                  ? 'border-brand bg-brand-light/50'
                                  : 'border-slate-200 bg-slate-50/70 hover:bg-slate-100'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 truncate text-xs font-bold text-slate-900">
                                  <span
                                    className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold ${
                                      isLightHex(note.colorHex || '#aaff7f')
                                        ? 'border-slate-700 text-slate-900'
                                        : 'border-transparent text-white'
                                    }`}
                                    style={{ backgroundColor: note.colorHex || '#aaff7f' }}
                                  >
                                    {idx + 1}
                                  </span>
                                  <span className="truncate">
                                    {note.title || `Note #${idx + 1}`}
                                  </span>
                                </span>
                                <span className="shrink-0 text-[10px] font-semibold text-slate-500">
                                  p.{note.pageNumber}
                                </span>
                              </div>
                              <p className="mt-1 line-clamp-2 text-[11px] text-slate-600">
                                {note.contents.trim() || '(Empty note — click to type)'}
                              </p>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Save / Export Controls */}
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
                  <label className="flex items-start gap-2 text-[11px] text-slate-700">
                    <input
                      type="checkbox"
                      checked={burnBadges}
                      onChange={(e) => {
                        setResultBytes(null);
                        setBurnBadges(e.target.checked);
                      }}
                      className="mt-0.5 h-3.5 w-3.5 accent-brand"
                    />
                    <span>Also stamp small numbered badge pins visibly onto pages</span>
                  </label>

                  <button
                    type="button"
                    disabled={
                      isSaving || (!hasUnsavedNotes && notes.every((n) => !n.contents.trim()))
                    }
                    onClick={() => void handleSavePdf()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-50"
                  >
                    {isSaving ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Saving Annotated PDF...</span>
                      </>
                    ) : (
                      <>
                        <MessageSquareText className="h-4 w-4" />
                        <span>Save PDF with Notes</span>
                      </>
                    )}
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={notes.every((n) => !n.contents.trim())}
                      onClick={() => handleExportDigest('md')}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export .md
                    </button>
                    <button
                      type="button"
                      disabled={notes.every((n) => !n.contents.trim())}
                      onClick={() => handleExportDigest('txt')}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export .txt
                    </button>
                  </div>
                </div>
              </aside>
            )}
          </div>

          {resultBytes && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-border bg-brand-light p-5">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-brand-dark">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Annotated PDF Ready</span>
                </div>
                <p className="mt-1 text-xs text-slate-700">
                  Saved with{' '}
                  <strong>{notes.filter((n) => n.contents.trim() && !n.markupType).length}</strong>{' '}
                  standard PDF sticky-note annotations (readable in Okular, Acrobat, Chrome, and
                  Master PDF Editor).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    triggerBlobDownload(
                      resultBytes,
                      deriveOutputFileName(loadedDoc.fileName, 'annotated', 'pdf'),
                      'application/pdf',
                    );
                    setHasUnsavedNotes(false);
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover"
                >
                  <Download className="h-4 w-4" />
                  Download Annotated PDF
                </button>
                <ShareButton
                  size="md"
                  files={{
                    bytes: resultBytes,
                    fileName: deriveOutputFileName(loadedDoc.fileName, 'annotated', 'pdf'),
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

function InteractiveViewerPage({
  pageNumber,
  widthPt,
  heightPt,
  dataUrl,
  stageWidthPx,
  viewerMode,
  pageNotes,
  noteNumberById,
  selectedNoteId,
  onSelectNote,
  onAddNote,
}: {
  pageNumber: number;
  widthPt: number;
  heightPt: number;
  dataUrl: string;
  stageWidthPx: number;
  viewerMode: ViewerMode;
  pageNotes: PdfNoteItem[];
  noteNumberById: Map<string, number>;
  selectedNoteId: string | null;
  onSelectNote: (id: string) => void;
  onAddNote: (xPt: number, yFromTopPt: number) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (viewerMode !== 'add-note') return;
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const rx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const ry = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    onAddNote(rx * widthPt, ry * heightPt);
  };

  return (
    <div
      ref={stageRef}
      onClick={handleStageClick}
      className={`relative max-w-full overflow-visible rounded-sm border border-slate-300 bg-white shadow-sm select-none ${
        viewerMode === 'add-note' ? 'cursor-crosshair' : 'cursor-default'
      }`}
      style={{ width: `${stageWidthPx}px` }}
    >
      <img
        src={dataUrl}
        alt={`Page ${pageNumber}`}
        draggable={false}
        className="block h-auto w-full"
      />

      {pageNotes.map((note) => {
        const leftPct = (note.xPt / Math.max(1, widthPt)) * 100;
        const topPct = (note.yFromTopPt / Math.max(1, heightPt)) * 100;
        const isSelected = note.id === selectedNoteId;
        const badgeNum = noteNumberById.get(note.id) ?? 1;
        const pinHex = note.colorHex || '#aaff7f';
        const lightPin = isLightHex(pinHex);

        return (
          <div
            key={note.id}
            style={{ left: `${leftPct}%`, top: `${topPct}%` }}
            className={`absolute -translate-x-1/2 -translate-y-1/2 ${isSelected ? 'z-30' : 'z-20'}`}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectNote(note.id);
              }}
              title={note.title || `Note #${badgeNum}`}
              className={`flex h-6 w-6 items-center justify-center rounded-full border-2 text-[11px] font-extrabold shadow-md transition hover:scale-110 ${
                lightPin ? 'border-slate-800 text-slate-900' : 'border-white text-white'
              } ${isSelected ? 'ring-2 ring-slate-900 scale-110' : ''}`}
              style={{ backgroundColor: pinHex }}
            >
              {badgeNum}
            </button>

            {isSelected && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="mt-1.5 w-52 rounded-lg border border-slate-200 bg-white p-2 text-left shadow-lg"
              >
                <div className="truncate text-[11px] font-bold text-slate-900">
                  {note.title || `Note #${badgeNum}`}
                </div>
                <div className="mt-0.5 line-clamp-3 text-[11px] whitespace-pre-wrap text-slate-600">
                  {note.contents.trim() || 'Type comment in the right panel...'}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ContinuousPageCard({
  buffer,
  pageMeta,
  zoomPct,
  stageWidthPx,
  showNotesPanel,
  viewerMode,
  pageNotes,
  noteNumberById,
  selectedNoteId,
  setRef,
  onSelectNote,
  onAddNote,
}: {
  buffer: ArrayBuffer;
  pageMeta: ExtractedPageLayout;
  zoomPct: number;
  stageWidthPx: number;
  showNotesPanel: boolean;
  viewerMode: ViewerMode;
  pageNotes: PdfNoteItem[];
  noteNumberById: Map<string, number>;
  selectedNoteId: string | null;
  setRef: (el: HTMLDivElement | null) => void;
  onSelectNote: (id: string) => void;
  onAddNote: (xPt: number, yFromTopPt: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(pageMeta.pageNumber <= 2);
  const [preview, setPreview] = useState<RenderedPagePreview | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || isVisible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '600px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVisible]);

  useEffect(() => {
    if (!isVisible) return;
    let cancelled = false;
    const renderWidth = Math.round((showNotesPanel ? 760 : 1040) * (zoomPct / 100));
    void renderPdfPagePreview(buffer, pageMeta.pageNumber, renderWidth).then((res) => {
      if (!cancelled) setPreview(res);
    });
    return () => {
      cancelled = true;
    };
  }, [buffer, pageMeta.pageNumber, isVisible, zoomPct, showNotesPanel]);

  const aspectHeightPx = Math.round(stageWidthPx * (pageMeta.height / Math.max(1, pageMeta.width)));

  return (
    <div
      ref={(el) => {
        containerRef.current = el;
        setRef(el);
      }}
      className="flex flex-col items-center"
    >
      {preview ? (
        <InteractiveViewerPage
          pageNumber={pageMeta.pageNumber}
          widthPt={preview.widthPt}
          heightPt={preview.heightPt}
          dataUrl={preview.dataUrl}
          stageWidthPx={stageWidthPx}
          viewerMode={viewerMode}
          pageNotes={pageNotes}
          noteNumberById={noteNumberById}
          selectedNoteId={selectedNoteId}
          onSelectNote={onSelectNote}
          onAddNote={onAddNote}
        />
      ) : (
        <div
          className="flex max-w-full items-center justify-center rounded-sm border border-slate-200 bg-white text-xs text-slate-400 shadow-xs"
          style={{ width: `${stageWidthPx}px`, height: `${aspectHeightPx}px` }}
        >
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-brand" />
          Page {pageMeta.pageNumber}
        </div>
      )}
    </div>
  );
}
