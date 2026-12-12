import { useCallback, useState } from 'react';
import { CheckCircle2, Download, Loader2, Lock, RotateCcw } from 'lucide-react';
import { OrganizeToolShell, PdfDropzone } from '../components/OrganizeToolShell';
import { getPdfPageCount, protectPdfBuffer } from '../lib/engineClient';
import {
  findUnsupportedPdfPasswordChars,
  type PdfEncryptionAlgorithm,
} from '../lib/pdfSuiteEngine';
import {
  deriveOutputFileName,
  formatBytes,
  readSinglePdfFile,
  triggerBlobDownload,
} from '../lib/pdfThumbnails';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface LoadedDoc {
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  buffer: ArrayBuffer;
}

export function ProtectPdfPage() {
  const [loadedDoc, setLoadedDoc] = useState<LoadedDoc | null>(null);
  const [userPassword, setUserPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [mode, setMode] = useState<'lock-cover' | 'metadata-shield'>('lock-cover');
  const [encryption, setEncryption] = useState<PdfEncryptionAlgorithm>('aes-256');
  const [allowPrinting, setAllowPrinting] = useState(true);
  const [allowCopying, setAllowCopying] = useState(false);
  const [scrubMetadata, setScrubMetadata] = useState(true);
  const [isProtecting, setIsProtecting] = useState(false);
  const [resultBytes, setResultBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setResultBytes(null);
    try {
      const pageCount = await getPdfPageCount(buffer);
      setLoadedDoc({
        fileName,
        fileSizeBytes: buffer.byteLength,
        pageCount,
        buffer,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read this PDF file.');
    }
  }, []);

  const handleFiles = async (files: FileList | null) => {
    setError(null);
    try {
      const loaded = await readSinglePdfFile(files);
      if (loaded) await loadBuffer(loaded.fileName, loaded.buffer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid file.');
    }
  };

  const unsupportedChars =
    encryption === 'rc4-128'
      ? findUnsupportedPdfPasswordChars(userPassword + (mode === 'lock-cover' ? ownerPassword : ''))
      : [];

  const handleLoadSample = async () => {
    const bytes = await generateSamplePdfBytes();
    await loadBuffer('sample-strategic-report.pdf', bytes.buffer.slice(0) as ArrayBuffer);
  };

  const handleProtect = async () => {
    if (!loadedDoc) return;
    if (!userPassword.trim()) {
      setError('Enter a password to protect this PDF.');
      return;
    }
    if (userPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (mode === 'lock-cover' && ownerPassword && ownerPassword === userPassword) {
      setError('Use a different permissions password, or leave it blank.');
      return;
    }
    if (unsupportedChars.length > 0) {
      setError(`Remove unsupported password characters: ${unsupportedChars.join(' ')}`);
      return;
    }

    setError(null);
    setResultBytes(null);
    setIsProtecting(true);
    try {
      const protectedBytes = await protectPdfBuffer(loadedDoc.buffer, {
        userPassword,
        ownerPassword: mode === 'lock-cover' && ownerPassword ? ownerPassword : undefined,
        allowPrinting,
        allowCopying,
        scrubMetadata,
        mode,
        encryption,
      });
      setResultBytes(protectedBytes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to protect PDF.');
    } finally {
      setIsProtecting(false);
    }
  };

  return (
    <OrganizeToolShell
      title="Protect PDF"
      description="Lock your PDF with standard PDF password encryption that Adobe Acrobat, Okular, Chrome, Firefox, and Edge all recognise."
      iconName="Lock"
      categoryLabel="Security"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
      steps={[
        {
          title: 'Choose PDF',
          description: 'Open any confidential PDF directly in browser memory — zero cloud uploads.',
        },
        {
          title: 'Set Password & Permissions',
          description:
            'Encrypt document objects with standard /Encrypt password protection or restrict printing and copying.',
        },
        {
          title: 'Download Protected PDF',
          description:
            'Prompts for your password in any standard PDF viewer and unlocks cleanly in Unlock PDF.',
        },
      ]}
    >
      {!loadedDoc && (
        <PdfDropzone
          iconName="Lock"
          heading="Drop a PDF to password-protect"
          hint="Encrypt PDF bytes locally with your password and clear sensitive document metadata."
          buttonLabel="Select PDF File"
          sampleLabel="Try Sample Report PDF"
          onFiles={handleFiles}
          onLoadSample={handleLoadSample}
        />
      )}

      {loadedDoc && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <div className="text-sm font-bold text-slate-900">{loadedDoc.fileName}</div>
              <div className="text-xs text-slate-500">
                {loadedDoc.pageCount} pages • {formatBytes(loadedDoc.fileSizeBytes)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setLoadedDoc(null);
                setResultBytes(null);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              New PDF
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setMode('lock-cover');
                setResultBytes(null);
              }}
              className={`rounded-xl border p-4 text-left transition ${
                mode === 'lock-cover'
                  ? 'border-brand bg-brand-light shadow-2xs'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="text-sm font-bold text-slate-900">
                Standard Password Encryption (Recommended)
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Standard PDF password encryption: Adobe Acrobat, Okular, Chrome, Firefox, and Edge
                ask for the password on open. The whole document is kept, including bookmarks and
                forms.
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setMode('metadata-shield');
                setResultBytes(null);
              }}
              className={`rounded-xl border p-4 text-left transition ${
                mode === 'metadata-shield'
                  ? 'border-brand bg-brand-light shadow-2xs'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="text-sm font-bold text-slate-900">
                Owner Permissions &amp; Metadata Shield
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Opens without a password, but the file is encrypted under your permissions password
                so viewers apply the print/copy limits. Viewers honour these limits voluntarily;
                they stop casual copying, not a determined user.
              </p>
            </button>
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  {mode === 'lock-cover' ? 'Document Password' : 'Permissions Password'}
                </label>
                <input
                  type="password"
                  value={userPassword}
                  onChange={(e) => {
                    setUserPassword(e.target.value);
                    setResultBytes(null);
                  }}
                  placeholder="Enter strong password"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-brand focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Confirm Password
                </label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    setResultBytes(null);
                  }}
                  placeholder="Re-enter password"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-brand focus:outline-none"
                />
              </div>
            </div>

            {mode === 'lock-cover' && (
              <div className="sm:w-1/2 sm:pr-2">
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Permissions Password (Optional)
                </label>
                <input
                  type="password"
                  value={ownerPassword}
                  onChange={(e) => {
                    setOwnerPassword(e.target.value);
                    setResultBytes(null);
                  }}
                  placeholder="Leave blank to use a random one"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-brand focus:outline-none"
                />
                <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                  Lets you lift the print/copy limits in Acrobat later. Must differ from the
                  document password, or the limits won&apos;t apply. Unlock PDF works with either
                  password.
                </p>
              </div>
            )}

            {unsupportedChars.length > 0 && (
              <p className="text-xs font-medium text-red-600">
                With RC4, PDF viewers can&apos;t reliably match these password characters:{' '}
                {unsupportedChars.join(' ')}. Use letters, numbers, spaces and common symbols
                (accented letters like é are fine), or switch to AES-256.
              </p>
            )}

            <div>
              <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                Encryption
              </label>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {(
                  [
                    [
                      'aes-256',
                      'AES-256 (Recommended)',
                      'Strong, modern. Any password characters.',
                    ],
                    [
                      'rc4-128',
                      'RC4 128-bit (Older viewers)',
                      'For readers older than ~2010. Weak; use a long password.',
                    ],
                  ] as const
                ).map(([value, label, hint]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      setEncryption(value);
                      setResultBytes(null);
                    }}
                    className={`rounded-lg border px-3 py-2 text-left transition ${
                      encryption === value
                        ? 'border-brand bg-brand-light'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900">{label}</div>
                    <div className="text-xs text-slate-500">{hint}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-1">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={allowPrinting}
                  onChange={(e) => setAllowPrinting(e.target.checked)}
                  className="h-4 w-4 accent-brand"
                />
                <span>Allow printing</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={allowCopying}
                  onChange={(e) => setAllowCopying(e.target.checked)}
                  className="h-4 w-4 accent-brand"
                />
                <span>Allow text copying</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={scrubMetadata}
                  onChange={(e) => setScrubMetadata(e.target.checked)}
                  className="h-4 w-4 accent-brand"
                />
                <span>Scrub author & producer metadata</span>
              </label>
            </div>

            <div className="pt-2">
              <button
                type="button"
                disabled={isProtecting}
                onClick={handleProtect}
                className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-60"
              >
                {isProtecting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Encrypting PDF...
                  </>
                ) : (
                  <>
                    <Lock className="h-4 w-4" />
                    Protect PDF
                  </>
                )}
              </button>
            </div>
          </div>

          {resultBytes && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-border bg-brand-light p-5">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-brand-dark">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>PDF Protected Successfully</span>
                </div>
                <p className="mt-1 text-xs text-slate-700">
                  Protected size: {formatBytes(resultBytes.byteLength)}. Keep your password safe to
                  unlock it later.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    triggerBlobDownload(
                      resultBytes,
                      deriveOutputFileName(loadedDoc.fileName, 'protected'),
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover"
                >
                  <Download className="h-4 w-4" />
                  Download Protected PDF
                </button>
                <ShareButton
                  size="md"
                  files={{
                    bytes: resultBytes,
                    fileName: deriveOutputFileName(loadedDoc.fileName, 'protected'),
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
