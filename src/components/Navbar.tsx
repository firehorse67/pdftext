import { Link, NavLink } from 'react-router-dom';
import { FileText } from 'lucide-react';

const NAV_ITEMS = [
  { label: 'All Tools', to: '/' },
  { label: 'PDF to Text', to: '/pdf-to-text' },
  { label: 'Edit PDF', to: '/edit-pdf' },
  { label: 'Viewer & Notes', to: '/pdf-notes' },
  { label: 'Merge', to: '/merge-pdf' },
  { label: 'Compress', to: '/compress-pdf' },
  { label: 'Sign', to: '/sign-pdf' },
  { label: 'Redact', to: '/redact-pdf' },
];

export function Navbar() {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link to="/" className="flex items-center gap-2.5 focus:outline-none">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
            <FileText className="h-5 w-5" />
          </span>
          <span className="text-lg font-extrabold tracking-tight text-slate-900">
            PDFTEXT<span className="font-semibold text-brand">.app</span>
          </span>
        </Link>

        <nav aria-label="Main navigation" className="hidden items-center gap-6 md:flex">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `text-sm font-medium transition-colors ${
                  isActive ? 'text-brand' : 'text-slate-600 hover:text-slate-900'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 sm:px-3 sm:py-1.5 sm:text-xs">
          <span className="h-2 w-2 shrink-0 rounded-full bg-brand" aria-hidden="true" />
          <span className="sm:hidden">In-Browser</span>
          <span className="hidden sm:inline">Browser-First Processing</span>
        </div>
      </div>
    </header>
  );
}
