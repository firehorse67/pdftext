import { useEffect, useState } from 'react';
import { FileSignature } from 'lucide-react';
import { inspectDigitalSignatures } from '../lib/engineClient';
import type { PdfSignatureInfo } from '../lib/pdfSuiteEngine';

type PdfSource = ArrayBuffer | Uint8Array | null | undefined;

// Each buffer is inspected once, however often the page re-renders.
const signatureCache = new WeakMap<ArrayBuffer | Uint8Array, Promise<PdfSignatureInfo>>();
const bufferIds = new WeakMap<ArrayBuffer | Uint8Array, number>();
let nextBufferId = 1;

function signaturesFor(buffer: ArrayBuffer | Uint8Array): Promise<PdfSignatureInfo> {
  let pending = signatureCache.get(buffer);
  if (!pending) {
    pending = inspectDigitalSignatures(buffer).catch(() => ({
      signatureCount: 0,
      isCertified: false,
    }));
    signatureCache.set(buffer, pending);
  }
  return pending;
}

function idFor(buffer: ArrayBuffer | Uint8Array): number {
  let id = bufferIds.get(buffer);
  if (!id) {
    id = nextBufferId++;
    bufferIds.set(buffer, id);
  }
  return id;
}

/** Warns that saving changes will invalidate the digital signatures in any of `sources`. */
export function SignedPdfNotice({ sources }: { sources: readonly PdfSource[] }) {
  const buffers = sources.filter((s): s is ArrayBuffer | Uint8Array => Boolean(s));
  const key = buffers.map(idFor).join(',');
  const [info, setInfo] = useState<PdfSignatureInfo>({ signatureCount: 0, isCertified: false });

  useEffect(() => {
    let cancelled = false;
    void Promise.all(buffers.map(signaturesFor)).then((results) => {
      if (cancelled) return;
      setInfo({
        signatureCount: results.reduce((sum, r) => sum + r.signatureCount, 0),
        isCertified: results.some((r) => r.isCertified),
      });
    });
    return () => {
      cancelled = true;
    };
    // `key` identifies the buffers; the array itself is rebuilt on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (info.signatureCount === 0 && !info.isCertified) return null;
  const count = info.signatureCount;
  return (
    <div
      role="status"
      className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
    >
      <FileSignature className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <span>
        {info.isCertified ? 'This PDF is certified' : 'This PDF is digitally signed'}
        {count > 0 && ` (${count} signature${count === 1 ? '' : 's'})`}. Saving changes with this
        tool will invalidate the signature, so keep the original if you need it to stay verifiable.
      </span>
    </div>
  );
}
