import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';

export function Footer() {
  return (
    <footer className="mt-16 border-t border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 py-8 text-sm text-slate-500 sm:flex-row sm:items-center sm:px-6">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-brand" />
          <span>
            <strong className="font-semibold text-slate-700">PDFtext</strong> — 100% client-side PDF
            tools. Zero server uploads.
          </span>
        </div>
        <div className="flex items-center gap-5">
          <Link to="/" className="hover:text-slate-900">
            All Tools
          </Link>
          <Link to="/pdf-to-text" className="font-medium text-brand-dark hover:text-brand">
            PDF to Plain Text
          </Link>
          <a href="https://goreyapps.com/" className="hover:text-slate-900">
            Gorey Apps
          </a>
          <a
            href="https://github.com/firehorse67/pdftext"
            target="_blank"
            rel="noreferrer"
            className="hover:text-slate-900"
          >
            GitHub
          </a>
        </div>
      </div>
      <p className="mx-auto max-w-6xl px-4 pb-8 text-xs text-slate-500 sm:px-6">
        Provided as-is, without warranty, under the{' '}
        <a
          href="https://github.com/firehorse67/pdftext/blob/main/LICENSE"
          target="_blank"
          rel="noreferrer"
          className="underline hover:text-slate-900"
        >
          MIT licence
        </a>
        . Check important results, such as redactions, signatures and recognized text, before you
        rely on or share them. For sensitive documents,{' '}
        <a
          href="https://github.com/firehorse67/pdftext#installation--running-locally"
          target="_blank"
          rel="noreferrer"
          className="underline hover:text-slate-900"
        >
          install PDFtext on your own computer
        </a>
        .
      </p>
    </footer>
  );
}
