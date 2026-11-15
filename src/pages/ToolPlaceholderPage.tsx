import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Clock, ShieldCheck, Sparkles } from 'lucide-react';
import { CATEGORY_LABELS, getToolBySlug, PDF_TOOLS } from '../data/tools';
import { ToolIcon } from '../components/ToolIcon';

export function ToolPlaceholderPage() {
  const { toolSlug } = useParams<{ toolSlug: string }>();
  const tool = toolSlug ? getToolBySlug(toolSlug) : undefined;

  if (!tool) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6">
        <h1 className="text-2xl font-bold text-slate-900">Tool not found</h1>
        <p className="mt-2 text-sm text-slate-600">
          Return to the directory to choose an available browser-based PDF tool.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to All Tools</span>
        </Link>
      </div>
    );
  }

  const relatedTools = PDF_TOOLS.filter(
    (candidate) =>
      candidate.id !== tool.id && (candidate.isReady || candidate.category === tool.category),
  ).slice(0, 4);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-2 text-xs text-slate-500">
        <Link to="/" className="hover:text-slate-900">
          Home
        </Link>
        <span>/</span>
        <span>{CATEGORY_LABELS[tool.category]}</span>
        <span>/</span>
        <span className="font-medium text-slate-800">{tool.name}</span>
      </nav>

      {/* Header */}
      <div className="text-center">
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
          {tool.name}
        </h1>
        <p className="mx-auto mt-2.5 max-w-xl text-sm text-slate-600 sm:text-base">
          {tool.description}
        </p>
        <div className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-brand-border bg-brand-light px-3.5 py-1 text-xs font-semibold text-brand-dark">
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>In-Browser Processing: Files stay on your device</span>
        </div>
      </div>

      {/* Workspace Card */}
      <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="mb-5 flex items-center justify-between">
          <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
            Workspace
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700 ring-1 ring-amber-200">
            <Clock className="h-3.5 w-3.5" />
            <span>Queued for Phase 3</span>
          </span>
        </div>

        <div className="rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/70 px-6 py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-brand-light text-brand">
            <ToolIcon name={tool.iconName} className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-lg font-bold text-slate-900">
            {tool.name} is scheduled for Phase 3
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
            Phase 1 (UI shell &amp; tool directory) and Phase 2 (the flagship{' '}
            <strong>PDF to Plain Text</strong> paragraph reconstructor) are live now. We will build
            this tool in-browser in Phase 3.
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/pdf-to-text"
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover"
            >
              <Sparkles className="h-4 w-4" />
              <span>Open PDF to Plain Text</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>All Tools</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Related Tools */}
      <section className="mt-12">
        <h2 className="text-lg font-bold text-slate-900">Related Tools</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {relatedTools.map((rel) => (
            <Link
              key={rel.id}
              to={rel.slug}
              className="rounded-xl border border-slate-200 bg-white p-4 transition hover:border-brand-border"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-light text-brand">
                  <ToolIcon name={rel.iconName} className="h-4 w-4" />
                </span>
                <span className="text-sm font-bold text-slate-900">{rel.name}</span>
              </div>
              <p className="mt-2 line-clamp-2 text-xs text-slate-600">{rel.description}</p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
