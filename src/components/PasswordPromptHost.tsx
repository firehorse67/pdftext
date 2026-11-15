import { useEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { subscribeToPasswordRequests, type PasswordRequest } from '../lib/passwordPrompt';

/** Modal that answers password requests from preparePdfForTools(). Mount once. */
export function PasswordPromptHost() {
  const [request, setRequest] = useState<PasswordRequest | null>(null);
  const [password, setPassword] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(
    () =>
      subscribeToPasswordRequests((next) => {
        setRequest(next);
        setPassword('');
      }),
    [],
  );

  useEffect(() => {
    if (request) inputRef.current?.focus();
  }, [request]);

  if (!request) return null;

  const submit = () => {
    if (password) request.resolve(password);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-password-title"
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
        onKeyDown={(e) => {
          if (e.key === 'Escape') request.resolve(null);
        }}
      >
        <div className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-brand" />
          <h2 id="pdf-password-title" className="text-base font-bold text-slate-900">
            Password required
          </h2>
        </div>
        <p className="mt-2 text-sm break-words text-slate-600">
          <strong className="text-slate-800">{request.fileName}</strong> is password-protected.
        </p>
        <form
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label htmlFor="pdf-password-input" className="sr-only">
            Document password
          </label>
          <input
            id="pdf-password-input"
            ref={inputRef}
            type="password"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Document password"
            aria-invalid={request.retry}
            aria-describedby={request.retry ? 'pdf-password-error' : undefined}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-brand focus:outline-none"
          />
          {request.retry && (
            <p
              id="pdf-password-error"
              role="alert"
              className="mt-2 text-xs font-semibold text-rose-700"
            >
              That password is incorrect. Try again.
            </p>
          )}
          <p className="mt-3 text-xs text-slate-500">
            The file is decrypted only in this window. Anything you save from it will not be
            password-protected; use Protect PDF to protect it again.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => request.resolve(null)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!password}
              className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
            >
              Open
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
