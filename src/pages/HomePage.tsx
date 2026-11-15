import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { CATEGORY_LABELS, PDF_TOOLS, type ToolCategory } from '../data/tools';
import { ToolIcon } from '../components/ToolIcon';

const CATEGORIES: Array<'all' | ToolCategory> = [
  'all',
  'convert',
  'organize',
  'security',
  'optimize',
];

export function HomePage() {
  const [selectedCategory, setSelectedCategory] = useState<'all' | ToolCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredTools = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return PDF_TOOLS.filter((tool) => {
      const matchesCategory =
        selectedCategory === 'all' || tool.category === selectedCategory;
      const matchesSearch =
        !query ||
        tool.name.toLowerCase().includes(query) ||
        tool.description.toLowerCase().includes(query) ||
        tool.category.toLowerCase().includes(query);
      return matchesCategory && matchesSearch;
    });
  }, [selectedCategory, searchQuery]);

  return (
    <div>
      {/* Hero Section */}
      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-14 text-center sm:px-6 sm:py-16">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-brand-border bg-brand-light px-4 py-1.5 text-xs font-semibold text-brand-dark">
            No accounts required. Free in-browser PDF tools.
          </div>

          <h1 className="mx-auto max-w-3xl text-4xl font-extrabold tracking-tight text-slate-900 sm:text-5xl">
            Every PDF tool you need.{' '}
            <span className="block text-brand">Built with privacy in mind.</span>
          </h1>

          <p className="mx-auto mt-5 max-w-2xl text-base text-slate-600 sm:text-lg">
            PDFtext processes your documents directly in your browser so your files stay on your
            device. Fast, free, and secure tools with zero server uploads.
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/pdf-to-text"
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-hover"
            >
              <Sparkles className="h-4 w-4" />
              <span>Open PDF to Plain Text</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href="#tool-directory"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 shadow-xs transition hover:border-slate-300 hover:bg-slate-50"
            >
              <span>Browse All {PDF_TOOLS.length} Tools</span>
            </a>
          </div>

          {/* 3 Privacy Cards */}
          <div className="mx-auto mt-10 grid max-w-4xl gap-4 text-left sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-5">
              <h2 className="text-sm font-bold text-brand">In-Browser Execution</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                All tools run locally in your browser memory via PDF.js, pdf-lib, and WebAssembly.
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-5">
              <h2 className="text-sm font-bold text-brand">100% Private &amp; Safe</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Documents never leave your computer or phone. Zero cloud storage or third-party tracking.
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-5">
              <h2 className="text-sm font-bold text-brand">Wiki &amp; AI Ready Text</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Reconstruct clean paragraphs and bullet lists from lengthy PDFs for instant search and AI querying.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Filter Bar & Tool Directory */}
      <section id="tool-directory" className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="mb-8 flex flex-col items-stretch justify-between gap-4 md:flex-row md:items-center">
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Tool categories">
            {CATEGORIES.map((category) => {
              const active = selectedCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedCategory(category)}
                  className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                    active
                      ? 'bg-brand text-white shadow-xs'
                      : 'border border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                  }`}
                >
                  {CATEGORY_LABELS[category]}
                </button>
              );
            })}
          </div>

          <div className="relative w-full md:w-80">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tools (e.g. plain text, merge)..."
              aria-label="Search tools"
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pr-4 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none"
            />
          </div>
        </div>

        {filteredTools.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
            <p className="text-sm font-semibold text-slate-700">
              No tools match &ldquo;{searchQuery}&rdquo;
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('all');
              }}
              className="mt-3 text-xs font-semibold text-brand-dark hover:text-brand"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {filteredTools.map((tool) => (
              <Link
                key={tool.id}
                to={tool.slug}
                className={`group flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-2xs transition hover:-translate-y-0.5 hover:shadow-md ${
                  tool.isFeatured
                    ? 'border-brand-border ring-1 ring-brand/25'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="mb-4 flex items-center justify-between gap-2">
                    <span
                      className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                        tool.isFeatured
                          ? 'bg-brand text-white'
                          : 'bg-brand-light text-brand'
                      }`}
                    >
                      <ToolIcon name={tool.iconName} />
                    </span>

                    <div className="flex items-center gap-1.5">
                      {tool.isFeatured && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-brand-light px-2.5 py-0.5 text-[11px] font-semibold text-brand-dark ring-1 ring-brand-border">
                          Key Feature
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          tool.isReady
                            ? 'bg-brand-light text-brand-dark ring-1 ring-brand-border'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        <ShieldCheck className="h-3 w-3" />
                        <span>{tool.isReady ? 'In-Browser' : 'Phase 3'}</span>
                      </span>
                    </div>
                  </div>

                  <h3 className="text-base font-bold text-slate-900 group-hover:text-brand">
                    {tool.name}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                    {tool.description}
                  </p>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3 text-xs font-semibold text-brand">
                  <span>{tool.isReady ? 'Open tool' : 'Preview workspace'}</span>
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
