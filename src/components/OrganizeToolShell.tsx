import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import { SignedPdfNotice } from './SignedPdfNotice';
import { ToolIcon } from './ToolIcon';
import type { PdfToolMeta } from '../data/tools';

export interface HowItWorksStep {
  title: string;
  description: string;
}

interface OrganizeToolShellProps {
  title: string;
  description: string;
  iconName: PdfToolMeta['iconName'];
  categoryLabel?: string;
  /** Optional "How it works" cards shown below the workspace. */
  steps?: [HowItWorksStep, HowItWorksStep, HowItWorksStep];
  error: string | null;
  /** PDFs this tool will re-save; shows a warning if any carries a digital signature. */
  sourcePdfs?: ReadonlyArray<ArrayBuffer | Uint8Array | null | undefined>;
  children: ReactNode;
}

export function OrganizeToolShell({
  title,
  description,
  categoryLabel = 'Organize',
  error,
  sourcePdfs,
  steps,
  children,
}: OrganizeToolShellProps) {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-2 text-xs text-slate-500">
        <Link to="/" className="hover:text-slate-900">
          Home
        </Link>
        <span>/</span>
        <span>{categoryLabel}</span>
        <span>/</span>
        <span className="font-medium text-slate-800">{title}</span>
      </nav>

      <div className="text-center">
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
          {title}
        </h1>
        <p className="mx-auto mt-2.5 max-w-2xl text-sm text-slate-600 sm:text-base">
          {description}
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

        {sourcePdfs && <SignedPdfNotice sources={sourcePdfs} />}

        {children}
      </div>

      {steps && (
        <section className="mt-14">
          <h2 className="text-center text-xl font-extrabold text-slate-900">How {title} Works</h2>
          <div className="mt-6 grid gap-5 sm:grid-cols-3">
            {steps.map((step, index) => (
              <div
                key={step.title}
                className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xs"
              >
                <span className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-brand-light text-sm font-bold text-brand-dark ring-1 ring-brand-border">
                  {index + 1}
                </span>
                <h3 className="mt-3 text-sm font-bold text-slate-900">{step.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{step.description}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

interface PdfDropzoneProps {
  iconName: PdfToolMeta['iconName'];
  heading: string;
  hint: string;
  buttonLabel: string;
  sampleLabel: string;
  multiple?: boolean;
  isBusy?: boolean;
  onFiles: (files: FileList | null) => void;
  onLoadSample: () => void;
}

export function PdfDropzone({
  iconName,
  heading,
  hint,
  buttonLabel,
  sampleLabel,
  multiple = false,
  isBusy = false,
  onFiles,
  onLoadSample,
}: PdfDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          onFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          onFiles(e.dataTransfer.files);
        }}
        className={`rounded-2xl border-2 border-dashed px-6 py-14 text-center transition ${
          isDragging
            ? 'border-brand bg-brand-light/70'
            : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
        }`}
      >
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-light text-brand shadow-2xs">
          <ToolIcon name={iconName} className="h-7 w-7" />
        </div>

        <h2 className="mt-4 text-lg font-bold text-slate-900">{heading}</h2>
        <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500 sm:text-sm">{hint}</p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-hover disabled:opacity-60"
          >
            <Upload className="h-4 w-4" />
            <span>{buttonLabel}</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={onLoadSample}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-2xs transition hover:border-brand-border hover:text-brand-dark disabled:opacity-60"
          >
            <Sparkles className="h-4 w-4 text-brand" />
            <span>{sampleLabel}</span>
          </button>
        </div>
      </div>
    </>
  );
}

interface PageThumbnailGraphicProps {
  dataUrl: string;
  pageNumber: number;
  rotationDeg?: number;
}

export function PageThumbnailGraphic({
  dataUrl,
  pageNumber,
  rotationDeg = 0,
}: PageThumbnailGraphicProps) {
  return (
    <div className="flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-100 p-2">
      <div
        className="flex h-full w-full items-center justify-center transition-transform duration-200"
        style={rotationDeg ? { transform: `rotate(${rotationDeg}deg)` } : undefined}
      >
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={`Page ${pageNumber}`}
            draggable={false}
            className="max-h-full max-w-full rounded-xs bg-white object-contain shadow-2xs"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center rounded-xs bg-white text-slate-400 shadow-2xs">
            <span className="text-xs font-bold text-slate-500">Page {pageNumber}</span>
          </div>
        )}
      </div>
    </div>
  );
}
