import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { FileText, Menu, X } from 'lucide-react';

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

const linkColour = (isActive: boolean) =>
  isActive ? 'text-brand' : 'text-slate-600 hover:text-slate-900';

export function Navbar() {
  // Below the lg breakpoint (tablets in portrait, phones) the links don't fit in one row, so
  // they move into a menu opened by a button.
  // The menu remembers the page it was opened on, so it closes itself when the page changes,
  // including with the browser's back button.
  const { pathname } = useLocation();
  const [menuOpenOn, setMenuOpenOn] = useState<string | null>(null);
  const isMenuOpen = menuOpenOn === pathname;
  const setIsMenuOpen = (open: boolean) => setMenuOpenOn(open ? pathname : null);

  useEffect(() => {
    if (!isMenuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpenOn(null);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [isMenuOpen]);

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link to="/" className="flex shrink-0 items-center gap-2.5 focus:outline-none">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
            <FileText className="h-5 w-5" />
          </span>
          <span className="text-lg font-extrabold tracking-tight text-slate-900">
            PDFTEXT<span className="font-semibold text-brand">.app</span>
          </span>
        </Link>

        <nav aria-label="Main navigation" className="hidden items-center gap-5 lg:flex xl:gap-6">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `py-1 text-sm font-medium whitespace-nowrap transition-colors pointer-coarse:py-3 ${linkColour(isActive)}`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <div className="flex items-center gap-2 whitespace-nowrap rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 sm:px-3 sm:py-1.5 sm:text-xs">
            <span className="h-2 w-2 shrink-0 rounded-full bg-brand" aria-hidden="true" />
            <span className="xl:hidden">In-Browser</span>
            <span className="hidden xl:inline">Browser-First Processing</span>
          </div>
          <button
            type="button"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            aria-expanded={isMenuOpen}
            aria-controls="main-menu"
            aria-label={isMenuOpen ? 'Close menu' : 'Open menu'}
            className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 lg:hidden"
          >
            {isMenuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
      </div>

      {isMenuOpen && (
        <nav
          id="main-menu"
          aria-label="Main navigation"
          className="border-t border-slate-200/80 px-4 pb-3 sm:px-6 lg:hidden"
        >
          <ul className="mx-auto grid max-w-6xl gap-1 pt-2 sm:grid-cols-2">
            {NAV_ITEMS.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.to === '/'}
                  onClick={() => setIsMenuOpen(false)}
                  className={({ isActive }) =>
                    `block rounded-xl px-3 py-3 text-base font-medium hover:bg-slate-100 ${linkColour(isActive)}`
                  }
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  );
}
