import { useCallback, useState } from 'react';
import {
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
  Lock,
  RotateCcw,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { OrganizeToolShell, PdfDropzone } from '../components/OrganizeToolShell';
import {
  getPdfPageCount,
  inspectPdfSecurity,
  protectPdfBuffer,
  unlockPdfBuffer,
} from '../lib/engineClient';
import { type PdfSecurityInfo } from '../lib/pdfSuiteEngine';
import {
  deriveOutputFileName,
  formatBytes,
  readSinglePdfFile,
  triggerBlobDownload,
} from '../lib/pdfThumbnails';
import { generateSamplePdfBytes } from '../lib/samplePdfGenerator';
import { ShareButton } from '../components/ShareButton';

interface LoadedUnlockDoc {
  fileName: string;
  fileSizeBytes: number;
  buffer: ArrayBuffer;
  security: PdfSecurityInfo;
}

export function UnlockPdfPage() {
  const [loadedDoc, setLoadedDoc] = useState<LoadedUnlockDoc | null>(null);
  const [password, setPassword] = useState('');
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [unlockedInfo, setUnlockedInfo] = useState<{
    bytes: Uint8Array;
    pageCount: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isUpgrading, setIsUpgrading] = useState(false);

  const loadBuffer = useCallback(async (fileName: string, buffer: ArrayBuffer) => {
    setError(null);
    setUnlockedInfo(null);
    setPassword('');
    try {
      const security = await inspectPdfSecurity(buffer);
      setLoadedDoc({
        fileName,
        fileSizeBytes: buffer.byteLength,
        buffer,
        security,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect this PDF file.');
    }
  }, []);

  const handleFiles = async (files: FileList | null) => {
    setError(null);
    try {
      const loaded = await readSinglePdfFile(files, { keepEncryption: true });
      if (loaded) await loadBuffer(loaded.fileName, loaded.buffer);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid file.');
    }
  };

  const handleLoadProtectedSample = async () => {
    const sample = await generateSamplePdfBytes();
    const locked = await protectPdfBuffer(sample, {
      userPassword: 'demo',
      allowPrinting: true,
      allowCopying: false,
      scrubMetadata: true,
      mode: 'lock-cover',
    });
    await loadBuffer(
      'sample-locked-demo-password.pdf',
      locked.buffer.slice(locked.byteOffset, locked.byteOffset + locked.byteLength) as ArrayBuffer,
    );
    setPassword('demo');
  };

  const handleUnlock = async () => {
    if (!loadedDoc) return;
    setError(null);
    setUnlockedInfo(null);
    setIsUnlocking(true);
    try {
      const unlockedBytes = await unlockPdfBuffer(loadedDoc.buffer, password);
      const pageCount = await getPdfPageCount(unlockedBytes);
      setUnlockedInfo({ bytes: unlockedBytes, pageCount });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unlock PDF with that password.');
    } finally {
      setIsUnlocking(false);
    }
  };

  // Re-protect an unlocked legacy PDFTextLockV1 file with standard AES-256 and the same password,
  // so any PDF viewer can open it.
  const handleUpgradeLegacy = async () => {
    if (!loadedDoc || !unlockedInfo) return;
    setError(null);
    setIsUpgrading(true);
    try {
      const upgraded = await protectPdfBuffer(unlockedInfo.bytes, {
        userPassword: password.trim(),
        allowPrinting: loadedDoc.security.allowPrinting,
        allowCopying: loadedDoc.security.allowCopying,
        scrubMetadata: false,
        mode: 'lock-cover',
        encryption: 'aes-256',
      });
      triggerBlobDownload(upgraded, deriveOutputFileName(loadedDoc.fileName, 'aes256'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not re-protect this PDF.');
    } finally {
      setIsUpgrading(false);
    }
  };

  return (
    <OrganizeToolShell
      title="Unlock PDF"
      description="Decrypt password-protected PDFs (AES-256, AES-128 or RC4) or legacy PDFTEXT lock files into a clean, unrestricted PDF locally."
      iconName="Unlock"
      categoryLabel="Security"
      error={error}
      sourcePdfs={[loadedDoc?.buffer]}
      steps={[
        {
          title: 'Upload Locked PDF',
          description:
            'Inspects standard PDF encryption, owner permission restrictions, or legacy envelopes locally.',
        },
        {
          title: 'Enter Password',
          description:
            'Provide the user/owner password if encrypted, or strip unrestricted owner locks.',
        },
        {
          title: 'Download Clean Copy',
          description:
            'Decrypts and restores your full original multi-page PDF without encryption.',
        },
      ]}
    >
      {!loadedDoc && (
        <PdfDropzone
          iconName="Unlock"
          heading="Drop a locked or restricted PDF to unlock"
          hint="Decrypts standard password-protected PDFs (user or owner password) and removes copy/print locks."
          buttonLabel="Select PDF File"
          sampleLabel='Try Demo Locked PDF (pwd: "demo")'
          onFiles={handleFiles}
          onLoadSample={handleLoadProtectedSample}
        />
      )}

      {loadedDoc && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <div className="text-sm font-bold text-slate-900">{loadedDoc.fileName}</div>
              <div className="text-xs text-slate-500">
                {formatBytes(loadedDoc.fileSizeBytes)} •{' '}
                {loadedDoc.security.isPdfTextLocked
                  ? 'Password-encrypted PDF detected'
                  : loadedDoc.security.isEncryptedOrRestricted
                    ? 'Owner permission restrictions detected'
                    : 'Standard unrestricted PDF structure'}
                {loadedDoc.security.encryptionLabel && ` (${loadedDoc.security.encryptionLabel})`}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setLoadedDoc(null);
                setUnlockedInfo(null);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              New PDF
            </button>
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-5">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-light text-brand">
                <KeyRound className="h-4 w-4" />
              </div>
              <div className="flex-1">
                <label className="block text-xs font-bold tracking-wider text-slate-500 uppercase">
                  {loadedDoc.security.isPdfTextLocked
                    ? 'Document Password (Required)'
                    : 'Document Password (Optional for permission-restricted PDFs)'}
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setUnlockedInfo(null);
                  }}
                  placeholder={
                    loadedDoc.security.isPdfTextLocked
                      ? 'Enter password to decrypt'
                      : 'Leave blank to strip owner permission locks'
                  }
                  className="mt-1.5 w-full max-w-md rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-brand focus:outline-none"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={isUnlocking}
              onClick={handleUnlock}
              className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-60"
            >
              {isUnlocking ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Unlocking PDF...
                </>
              ) : (
                <>
                  <Unlock className="h-4 w-4" />
                  Unlock PDF
                </>
              )}
            </button>
          </div>

          {unlockedInfo && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-border bg-brand-light p-5">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-brand-dark">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>PDF Unlocked ({unlockedInfo.pageCount} pages restored)</span>
                </div>
                <p className="mt-1 text-xs text-slate-700">
                  Clean unrestricted file size: {formatBytes(unlockedInfo.bytes.byteLength)}.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    triggerBlobDownload(
                      unlockedInfo.bytes,
                      deriveOutputFileName(loadedDoc.fileName, 'unlocked'),
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover"
                >
                  <Download className="h-4 w-4" />
                  Download Unlocked PDF
                </button>
                <ShareButton
                  size="md"
                  files={{
                    bytes: unlockedInfo.bytes,
                    fileName: deriveOutputFileName(loadedDoc.fileName, 'unlocked'),
                  }}
                />
              </div>
            </div>
          )}

          {unlockedInfo && loadedDoc.security.isLegacyEnvelope && password.trim() && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 p-5">
              <div className="max-w-xl">
                <div className="flex items-center gap-2 text-sm font-bold text-amber-900">
                  <ShieldCheck className="h-4 w-4" />
                  <span>Upgrade this file to standard encryption</span>
                </div>
                <p className="mt-1 text-xs text-amber-900">
                  It uses PDFtext&apos;s old lock format, which only this app can open. Save a copy
                  protected with standard AES-256 and the same password, so Acrobat, Chrome, Okular
                  and other viewers can open it.
                </p>
              </div>
              <button
                type="button"
                disabled={isUpgrading}
                onClick={() => void handleUpgradeLegacy()}
                className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-white px-4 py-2.5 text-sm font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
              >
                {isUpgrading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Lock className="h-4 w-4" />
                )}
                Download AES-256 Copy
              </button>
            </div>
          )}
        </div>
      )}
    </OrganizeToolShell>
  );
}
