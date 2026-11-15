/** Protect / Unlock PDF on top of the standard security handler in ../pdfEncryption.ts, plus the legacy PDFTextLockV1 envelope. */
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib';
import {
  assertSupportedSecurity,
  authenticateStandardPassword,
  buildPermissionFlags,
  decryptStandardEncryptedPdf,
  describePdfEncryption,
  encryptPdfDocument,
  findUnsupportedPdfPasswordChars,
  generateRandomPassword,
  parseStandardSecurity,
  type PdfAuthResult,
  type PdfEncryptionAlgorithm,
} from '../pdfEncryption';
import { mayBeEncrypted } from '../encryptionScan';
import { clearPdfMetadata, toUint8Array } from './shared';

/** Fast check (runs in the engine worker): could this PDF be encrypted? */
export async function looksEncrypted(buffer: ArrayBuffer | Uint8Array): Promise<boolean> {
  return mayBeEncrypted(toUint8Array(buffer));
}

export interface ProtectPdfOptions {
  userPassword: string;
  ownerPassword?: string;
  allowPrinting: boolean;
  allowCopying: boolean;
  scrubMetadata: boolean;
  mode?: 'lock-cover' | 'metadata-shield';
  /** Defaults to AES-256; RC4 128-bit only for very old PDF viewers. */
  encryption?: PdfEncryptionAlgorithm;
}

export interface PdfSecurityInfo {
  isPdfTextLocked: boolean;
  isEncryptedOrRestricted: boolean;
  allowPrinting: boolean;
  allowCopying: boolean;
  /** e.g. "AES-256" or "RC4 128-bit", for standard-encrypted PDFs. */
  encryptionLabel?: string;
  /** PDFtext's old proprietary lock format, which only this app can open. */
  isLegacyEnvelope?: boolean;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (v: number, n: number) => (v >>> n) | (v << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i], false);
  return out;
}

function deriveStreamXor(payload: Uint8Array, password: string, salt: Uint8Array): Uint8Array {
  const pwdBytes = new TextEncoder().encode(password);
  const seed = new Uint8Array(salt.length + pwdBytes.length);
  seed.set(salt, 0);
  seed.set(pwdBytes, salt.length);
  let blockKey = sha256(seed);
  // Key stretching rounds
  for (let r = 0; r < 64; r++) {
    const next = new Uint8Array(blockKey.length + salt.length);
    next.set(blockKey, 0);
    next.set(salt, blockKey.length);
    blockKey = sha256(next);
  }

  const output = new Uint8Array(payload.length);
  const counterBuf = new Uint8Array(blockKey.length + 4);
  counterBuf.set(blockKey, 0);
  const ctrView = new DataView(counterBuf.buffer);

  let offset = 0;
  let counter = 0;
  while (offset < payload.length) {
    ctrView.setUint32(blockKey.length, counter++, false);
    const pad = sha256(counterBuf);
    const take = Math.min(32, payload.length - offset);
    for (let i = 0; i < take; i++) {
      output[offset + i] = payload[offset + i] ^ pad[i];
    }
    offset += take;
  }
  return output;
}

const LOCK_MAGIC = new Uint8Array([0x50, 0x44, 0x46, 0x54, 0x4c, 0x4b, 0x30, 0x31]); // PDFTLK01
const LOCK_CATALOG_KEY = 'PDFTextLockV1';

/**
 * Protects a PDF with standard PDF password encryption (AES-256 by default, or 128-bit RC4 for
 * very old viewers). `lock-cover` requires the password to open; `metadata-shield` opens without
 * a password but applies owner print/copy permissions. The whole document is kept (bookmarks,
 * forms, attachments, metadata) unless metadata scrubbing is requested.
 */
export async function protectPdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: ProtectPdfOptions,
): Promise<Uint8Array> {
  if (!options.userPassword.trim()) {
    throw new Error('Enter a password to protect this PDF.');
  }
  const algorithm = options.encryption ?? 'aes-256';
  if (algorithm === 'rc4-128') {
    for (const pwd of [options.userPassword, options.ownerPassword ?? '']) {
      const unsupported = findUnsupportedPdfPasswordChars(pwd);
      if (unsupported.length > 0) {
        throw new Error(
          `Password contains characters older PDF viewers can't reliably match (${unsupported.join(' ')}). Use letters, numbers, spaces and common symbols (accented Latin letters like é or ü are fine), or choose AES-256.`,
        );
      }
    }
  }

  const rawBytes = toUint8Array(buffer);
  const srcDoc = await PDFDocument.load(rawBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  if (srcDoc.isEncrypted) {
    throw new Error(
      'This PDF is already encrypted. Unlock it first, then protect it with a new password.',
    );
  }
  const mode = options.mode ?? 'lock-cover';

  if (options.scrubMetadata) {
    clearPdfMetadata(srcDoc);
    srcDoc.catalog.delete(PDFName.of('Metadata')); // XMP copy of the same metadata
  }
  if (mode === 'metadata-shield') {
    srcDoc.setKeywords([
      `pdftext-shield:print=${options.allowPrinting ? 'yes' : 'no'}`,
      `pdftext-shield:copy=${options.allowCopying ? 'yes' : 'no'}`,
    ]);
  }

  // Re-save without object streams so every object can be encrypted individually.
  const cleanBytes = await srcDoc.save({ useObjectStreams: false, updateFieldAppearances: false });
  const encDoc = await PDFDocument.load(cleanBytes, { updateMetadata: false });

  // In lock-cover mode an owner password equal to the open password would grant full owner
  // rights to anyone who can open the file, silently voiding the print/copy restrictions.
  // When none is supplied, use a random one: the file still unlocks with the open password.
  return encryptPdfDocument(encDoc, {
    userPassword: mode === 'lock-cover' ? options.userPassword : '',
    ownerPassword:
      mode === 'lock-cover'
        ? options.ownerPassword || generateRandomPassword()
        : options.userPassword,
    permissions: buildPermissionFlags(options),
    algorithm,
  });
}

/**
 * Inspects whether a PDF uses standard PDF `/Encrypt` encryption, a legacy `PDFTextLockV1` envelope, or shield permissions.
 */
export async function inspectPdfSecurity(
  buffer: ArrayBuffer | Uint8Array,
): Promise<PdfSecurityInfo> {
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false });
  const security = parseStandardSecurity(doc);

  if (security) {
    let requiresOpenPassword = true;
    try {
      requiresOpenPassword = !(await authenticateStandardPassword(security, ''));
    } catch {
      // Unsupported or damaged security; Unlock will explain when tried.
    }
    return {
      isPdfTextLocked: requiresOpenPassword,
      isEncryptedOrRestricted: true,
      allowPrinting: (security.p & 4) !== 0,
      allowCopying: (security.p & 16) !== 0,
      encryptionLabel: describePdfEncryption(security),
    };
  }

  const lockEntry = doc.catalog.get(PDFName.of(LOCK_CATALOG_KEY));
  const isPdfTextLocked = Boolean(lockEntry);
  const keywords = doc.getKeywords() ?? '';
  return {
    isPdfTextLocked,
    isLegacyEnvelope: isPdfTextLocked,
    isEncryptedOrRestricted:
      isPdfTextLocked || doc.isEncrypted || keywords.includes('pdftext-shield:'),
    allowPrinting: !keywords.includes('print=no'),
    allowCopying: !keywords.includes('copy=no'),
  };
}

/**
 * Unlocks a standard password-protected PDF (RC4, AES-128 or AES-256), legacy `PDFTextLockV1`
 * envelope, or owner-restricted PDF into a clean unencrypted PDF.
 */
export async function unlockPdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  password?: string,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false });
  const security = parseStandardSecurity(doc);

  if (security) {
    assertSupportedSecurity(security);
    const rawPwd = password ?? '';
    const trimmedPwd = rawPwd.trim();
    let auth: PdfAuthResult | null = null;
    for (const candidate of new Set([rawPwd, trimmedPwd, ''])) {
      auth = await authenticateStandardPassword(security, candidate);
      if (auth) break;
    }
    if (!auth) {
      if (!trimmedPwd) {
        throw new Error('This PDF requires a password to unlock.');
      }
      throw new Error('Invalid password for protected PDF.');
    }
    return decryptStandardEncryptedPdf(toUint8Array(buffer), security, auth.fileKey);
  }

  const lockEntry = doc.catalog.get(PDFName.of(LOCK_CATALOG_KEY));

  if (lockEntry) {
    const resolved = doc.context.lookup(lockEntry);
    if (!(resolved instanceof PDFRawStream)) {
      throw new Error('Locked PDF envelope is corrupted.');
    }
    const envelope = decodePDFRawStream(resolved).decode();
    for (let i = 0; i < LOCK_MAGIC.length; i++) {
      if (envelope[i] !== LOCK_MAGIC[i]) {
        throw new Error('Unrecognized lock envelope format.');
      }
    }

    const pwd = (password ?? '').trim();
    if (!pwd) {
      throw new Error('This PDF requires a password to unlock.');
    }

    const saltOffset = LOCK_MAGIC.length;
    const hashOffset = saltOffset + 16;
    const payloadOffset = hashOffset + 32;
    const salt = envelope.subarray(saltOffset, hashOffset);
    const expectedHash = envelope.subarray(hashOffset, payloadOffset);
    const actualHash = sha256(new Uint8Array([...salt, ...new TextEncoder().encode(pwd)]));

    for (let i = 0; i < 32; i++) {
      if (expectedHash[i] !== actualHash[i]) {
        throw new Error('Invalid password for protected PDF.');
      }
    }

    const encryptedPayload = envelope.subarray(payloadOffset);
    return deriveStreamXor(encryptedPayload, pwd, salt);
  }

  // Not encrypted: drop PDFtext's "metadata shield" permission markers, keep everything else.
  const keywords = (doc.getKeywords() ?? '')
    .split(/\s+/)
    .filter((word) => word && !word.startsWith('pdftext-shield:'));
  doc.setKeywords(keywords);
  return doc.save({ updateFieldAppearances: false });
}
