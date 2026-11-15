/**
 * Standard PDF security handler (ISO 32000-1 §7.6.3 and ISO 32000-2 §7.6.4): password
 * authentication, decryption and encryption for RC4 (40–128 bit, V1/V2), AES-128 (V4, AESV2)
 * and AES-256 (V5, R5/R6, AESV3).
 *
 * MD5 and RC4 are implemented here (WebCrypto has neither); AES and SHA-2 use WebCrypto.
 */
import {
  PDFArray,
  PDFBool,
  PDFContext,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFObjectStreamParser,
  PDFParser,
  PDFRawStream,
  PDFRef,
  PDFString,
  PDFWriter,
  PDFXRefStreamParser,
} from '@cantoo/pdf-lib';

export type PdfEncryptionAlgorithm = 'aes-256' | 'rc4-128';
export type PdfPasswordEncoding = 'latin1' | 'utf8';
type CryptMethod = 'identity' | 'rc4' | 'aesv2' | 'aesv3';

/* ------------------------------------------------------------------ */
/* Byte helpers, MD5 and RC4                                           */
/* ------------------------------------------------------------------ */

const MD5_S = new Uint8Array([
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14,
  20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6,
  10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]);

const MD5_K = Uint32Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000),
);

export function md5(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      M[i] = view.getUint32(offset + i * 4, true);
    }
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) & 15;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) & 15;
      }
      const sum = (A + F + MD5_K[i] + M[g]) >>> 0;
      const shift = MD5_S[i];
      const rot = ((sum << shift) | (sum >>> (32 - shift))) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rot) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return out;
}

export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
  }
  const out = new Uint8Array(data.length);
  let x = 0;
  let y = 0;
  for (let n = 0; n < data.length; n++) {
    x = (x + 1) & 0xff;
    y = (y + s[x]) & 0xff;
    const tmp = s[x];
    s[x] = s[y];
    s[y] = tmp;
    out[n] = data[n] ^ s[(s[x] + s[y]) & 0xff];
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function equalBytePrefix(a: Uint8Array, b: Uint8Array, len: number): boolean {
  if (a.length < len || b.length < len) return false;
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

/** WebCrypto wants ArrayBuffer-backed input; copy to satisfy that and avoid shared views. */
function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer as ArrayBuffer;
}

const EMPTY = new Uint8Array(0);
const ZERO_IV = new Uint8Array(16);

/* ------------------------------------------------------------------ */
/* AES and SHA-2 via WebCrypto                                         */
/* ------------------------------------------------------------------ */

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) {
    throw new Error('This browser does not provide the Web Crypto API needed for PDF encryption.');
  }
  return s;
}

const aesKeyCache = new WeakMap<Uint8Array, Promise<CryptoKey>>();

function importAesKey(key: Uint8Array): Promise<CryptoKey> {
  let cached = aesKeyCache.get(key);
  if (!cached) {
    cached = subtle().importKey('raw', toBuffer(key), 'AES-CBC', false, ['encrypt', 'decrypt']);
    aesKeyCache.set(key, cached);
  }
  return cached;
}

/** AES-CBC with PKCS#7 padding (what PDF uses for strings and streams). */
async function aesCbcEncrypt(
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> {
  const out = await subtle().encrypt(
    { name: 'AES-CBC', iv: toBuffer(iv) },
    await importAesKey(key),
    toBuffer(data),
  );
  return new Uint8Array(out);
}

/** AES-CBC without padding; `data` must be a multiple of 16 bytes. */
async function aesCbcEncryptNoPad(
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> {
  return (await aesCbcEncrypt(key, iv, data)).subarray(0, data.length);
}

/**
 * AES-CBC decryption without padding. WebCrypto always checks PKCS#7 padding, so append one
 * extra ciphertext block that decrypts to a full padding block and gets stripped again.
 */
async function aesCbcDecryptNoPad(
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> {
  if (data.length === 0) return EMPTY;
  const cryptoKey = await importAesKey(key);
  const lastBlock = data.subarray(data.length - 16);
  const filler = new Uint8Array(
    await subtle().encrypt(
      { name: 'AES-CBC', iv: toBuffer(lastBlock) },
      cryptoKey,
      toBuffer(new Uint8Array(16).fill(16)),
    ),
  ).subarray(0, 16);
  const out = await subtle().decrypt(
    { name: 'AES-CBC', iv: toBuffer(iv) },
    cryptoKey,
    toBuffer(concatBytes(data, filler)),
  );
  return new Uint8Array(out);
}

/** AES-CBC with PKCS#7 padding, tolerant of the malformed padding some PDF writers produce. */
async function aesCbcDecrypt(
  key: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> {
  try {
    const out = await subtle().decrypt(
      { name: 'AES-CBC', iv: toBuffer(iv) },
      await importAesKey(key),
      toBuffer(data),
    );
    return new Uint8Array(out);
  } catch {
    const raw = await aesCbcDecryptNoPad(key, iv, data);
    const pad = raw[raw.length - 1];
    return pad >= 1 && pad <= 16 ? raw.subarray(0, raw.length - pad) : raw;
  }
}

async function sha(
  algorithm: 'SHA-256' | 'SHA-384' | 'SHA-512',
  data: Uint8Array,
): Promise<Uint8Array> {
  return new Uint8Array(await subtle().digest(algorithm, toBuffer(data)));
}

/* ------------------------------------------------------------------ */
/* Passwords                                                           */
/* ------------------------------------------------------------------ */

// ISO 32000-1 §7.6.3.3 standard 32-byte password padding string
const PDF_PASSWORD_PAD = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function isSupportedRc4PasswordCode(code: number): boolean {
  // Printable ASCII plus the Latin-1 range where PDFDocEncoding and ISO-8859-1 agree,
  // so Acrobat (PDFDocEncoding) and PDF.js/Chrome/Firefox (Latin-1) derive the same key.
  return (code >= 0x20 && code <= 0x7e) || (code >= 0xa1 && code <= 0xff && code !== 0xad);
}

/**
 * Returns the distinct characters in a password that cannot be used with RC4 (revision 2–4)
 * PDF encryption. AES-256 accepts any Unicode password.
 */
export function findUnsupportedPdfPasswordChars(pwd: string): string[] {
  const bad = new Set<string>();
  for (const ch of pwd) {
    if (!isSupportedRc4PasswordCode(ch.codePointAt(0) ?? 0)) bad.add(ch);
  }
  return Array.from(bad);
}

function encodeLegacyPassword(pwd: string, encoding: PdfPasswordEncoding): Uint8Array {
  if (encoding === 'utf8') return new TextEncoder().encode(pwd);
  const out = new Uint8Array(pwd.length);
  for (let i = 0; i < pwd.length; i++) out[i] = pwd.charCodeAt(i) & 0xff;
  return out;
}

/** Revision 5–6 passwords: UTF-8 after SASLprep (approximated by NFKC), at most 127 bytes. */
function encodeAes256Password(pwd: string): Uint8Array {
  return new TextEncoder().encode(pwd.normalize('NFKC')).subarray(0, 127);
}

function padPdfPassword(pwd: string, encoding: PdfPasswordEncoding = 'latin1'): Uint8Array {
  const encoded = encodeLegacyPassword(pwd, encoding);
  const out = new Uint8Array(32);
  const take = Math.min(32, encoded.length);
  out.set(encoded.subarray(0, take), 0);
  if (take < 32) {
    out.set(PDF_PASSWORD_PAD.subarray(0, 32 - take), take);
  }
  return out;
}

/** A random password used as the owner password when the user doesn't set one. */
export function generateRandomPassword(): string {
  return bytesToHex(randomBytes(16));
}

/**
 * Builds the /P permission flags. Reserved bits 7–8 and 13–32 are set; bit 10 (extract for
 * accessibility) is always granted so screen readers keep working when copying is restricted.
 */
export function buildPermissionFlags(options: {
  allowPrinting: boolean;
  allowCopying: boolean;
}): number {
  let mask = 0xfffff0c0 | (1 << 9);
  if (options.allowPrinting) mask |= (1 << 2) | (1 << 11);
  if (options.allowCopying) mask |= 1 << 4;
  return mask | 0;
}

/* ------------------------------------------------------------------ */
/* Revision 2–4 (RC4 / AES-128) key algorithms, ISO 32000-1 §7.6.3     */
/* ------------------------------------------------------------------ */

function deriveOwnerRc4Key(
  ownerPwd: string,
  revision: number,
  keyLenBytes: number,
  encoding: PdfPasswordEncoding = 'latin1',
): Uint8Array {
  let digest = md5(padPdfPassword(ownerPwd, encoding));
  if (revision >= 3) {
    for (let i = 0; i < 50; i++) {
      digest = md5(digest.subarray(0, keyLenBytes));
    }
  }
  return digest.subarray(0, keyLenBytes);
}

function computeLegacyOwnerValue(
  userPwd: string,
  ownerPwd: string,
  revision: number,
  keyLenBytes: number,
): Uint8Array {
  const rc4Key = deriveOwnerRc4Key(ownerPwd || userPwd, revision, keyLenBytes);
  let acc = rc4(rc4Key, padPdfPassword(userPwd));
  if (revision >= 3) {
    const tempKey = new Uint8Array(rc4Key.length);
    for (let i = 1; i <= 19; i++) {
      for (let k = 0; k < rc4Key.length; k++) tempKey[k] = rc4Key[k] ^ i;
      acc = rc4(tempKey, acc);
    }
  }
  return acc;
}

function computeLegacyFileKey(
  paddedUser32: Uint8Array,
  ownerValueO: Uint8Array,
  permissionsP: number,
  fileId0: Uint8Array,
  revision: number,
  keyLenBytes: number,
  encryptMetadata = true,
): Uint8Array {
  const pBytes = new Uint8Array([
    permissionsP & 0xff,
    (permissionsP >>> 8) & 0xff,
    (permissionsP >>> 16) & 0xff,
    (permissionsP >>> 24) & 0xff,
  ]);
  const extra =
    revision >= 4 && !encryptMetadata ? new Uint8Array([0xff, 0xff, 0xff, 0xff]) : EMPTY;
  let digest = md5(
    concatBytes(paddedUser32.subarray(0, 32), ownerValueO.subarray(0, 32), pBytes, fileId0, extra),
  );
  if (revision >= 3) {
    for (let i = 0; i < 50; i++) {
      digest = md5(digest.subarray(0, keyLenBytes));
    }
  }
  return digest.subarray(0, keyLenBytes);
}

function computeLegacyUserValue(
  fileKey: Uint8Array,
  fileId0: Uint8Array,
  revision: number,
): Uint8Array {
  if (revision < 3) {
    return rc4(fileKey, PDF_PASSWORD_PAD);
  }
  let acc = rc4(fileKey, md5(concatBytes(PDF_PASSWORD_PAD, fileId0)));
  const tempKey = new Uint8Array(fileKey.length);
  for (let i = 1; i <= 19; i++) {
    for (let k = 0; k < fileKey.length; k++) tempKey[k] = fileKey[k] ^ i;
    acc = rc4(tempKey, acc);
  }
  const out = new Uint8Array(32);
  out.set(acc.subarray(0, 16), 0);
  out.set(PDF_PASSWORD_PAD.subarray(0, 16), 16);
  return out;
}

function authenticateLegacyPassword(
  password: string,
  info: StandardSecurityInfo,
  encoding: PdfPasswordEncoding,
): PdfAuthResult | null {
  const { o, u, p, fileId0, r, keyLenBytes, encryptMetadata } = info;
  const compareLen = r >= 3 ? 16 : 32;

  // ISO 32000-1 Algorithm 6: user password
  const userKey = computeLegacyFileKey(
    padPdfPassword(password, encoding),
    o,
    p,
    fileId0,
    r,
    keyLenBytes,
    encryptMetadata,
  );
  if (equalBytePrefix(computeLegacyUserValue(userKey, fileId0, r), u, compareLen)) {
    return { fileKey: userKey, role: 'user' };
  }

  // ISO 32000-1 Algorithm 7: owner password (recover the user password from /O)
  const ownerRc4Key = deriveOwnerRc4Key(password, r, keyLenBytes, encoding);
  let acc: Uint8Array = o.subarray(0, 32);
  if (r >= 3) {
    const tempKey = new Uint8Array(ownerRc4Key.length);
    for (let i = 19; i >= 1; i--) {
      for (let k = 0; k < ownerRc4Key.length; k++) tempKey[k] = ownerRc4Key[k] ^ i;
      acc = rc4(tempKey, acc);
    }
  }
  const recoveredUserPadded = rc4(ownerRc4Key, acc);
  const ownerKey = computeLegacyFileKey(
    recoveredUserPadded,
    o,
    p,
    fileId0,
    r,
    keyLenBytes,
    encryptMetadata,
  );
  if (equalBytePrefix(computeLegacyUserValue(ownerKey, fileId0, r), u, compareLen)) {
    return { fileKey: ownerKey, role: 'owner' };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Revision 5–6 (AES-256) key algorithms, ISO 32000-2 §7.6.4.3         */
/* ------------------------------------------------------------------ */

/** Algorithm 2.B (R6) or plain SHA-256 (R5). */
async function computeAes256Hash(
  password: Uint8Array,
  salt: Uint8Array,
  userData: Uint8Array,
  revision: number,
): Promise<Uint8Array> {
  let k = await sha('SHA-256', concatBytes(password, salt, userData));
  if (revision < 6) return k;

  let e: Uint8Array = EMPTY;
  let round = 0;
  while (round < 64 || e[e.length - 1] > round - 32) {
    const unit = concatBytes(password, k, userData);
    const k1 = new Uint8Array(unit.length * 64);
    for (let i = 0; i < 64; i++) k1.set(unit, i * unit.length);
    e = await aesCbcEncryptNoPad(k.slice(0, 16), k.slice(16, 32), k1);
    let sum = 0;
    for (let i = 0; i < 16; i++) sum += e[i];
    const algorithm = (['SHA-256', 'SHA-384', 'SHA-512'] as const)[sum % 3];
    k = await sha(algorithm, e);
    round++;
  }
  return k.subarray(0, 32);
}

async function authenticateAes256Password(
  password: string,
  info: StandardSecurityInfo,
): Promise<PdfAuthResult | null> {
  const { o, u, oe, ue, r } = info;
  if (o.length < 48 || u.length < 48 || oe.length < 32 || ue.length < 32) {
    throw new Error('Encrypted PDF security dictionary is incomplete or corrupted.');
  }
  const pwd = encodeAes256Password(password);
  const u48 = u.subarray(0, 48);

  const ownerHash = await computeAes256Hash(pwd, o.subarray(32, 40), u48, r);
  if (equalBytePrefix(ownerHash, o, 32)) {
    const keyKey = await computeAes256Hash(pwd, o.subarray(40, 48), u48, r);
    return {
      fileKey: await aesCbcDecryptNoPad(keyKey, ZERO_IV, oe.subarray(0, 32)),
      role: 'owner',
    };
  }

  const userHash = await computeAes256Hash(pwd, u.subarray(32, 40), EMPTY, r);
  if (equalBytePrefix(userHash, u, 32)) {
    const keyKey = await computeAes256Hash(pwd, u.subarray(40, 48), EMPTY, r);
    return { fileKey: await aesCbcDecryptNoPad(keyKey, ZERO_IV, ue.subarray(0, 32)), role: 'user' };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Reading the /Encrypt dictionary                                     */
/* ------------------------------------------------------------------ */

export interface StandardSecurityInfo {
  encryptRef: PDFRef | undefined;
  /** Security handler name, e.g. "Standard" or "Adobe.PubSec" (certificate security). */
  filter: string;
  v: number;
  r: number;
  keyLenBytes: number;
  p: number;
  o: Uint8Array;
  u: Uint8Array;
  oe: Uint8Array;
  ue: Uint8Array;
  fileId0: Uint8Array;
  encryptMetadata: boolean;
  stringMethod: CryptMethod;
  streamMethod: CryptMethod;
}

export interface PdfAuthResult {
  fileKey: Uint8Array;
  role: 'user' | 'owner';
}

function lookupBytes(dict: PDFDict, key: string): Uint8Array {
  const value = dict.lookup(PDFName.of(key));
  return value instanceof PDFString || value instanceof PDFHexString ? value.asBytes() : EMPTY;
}

function resolveCryptMethod(
  encryptDict: PDFDict,
  v: number,
  filterKey: 'StmF' | 'StrF',
): CryptMethod {
  if (v < 4) return 'rc4';
  const filterName = encryptDict.lookup(PDFName.of(filterKey));
  if (!(filterName instanceof PDFName) || filterName === PDFName.of('Identity')) return 'identity';
  const cf = encryptDict.lookup(PDFName.of('CF'));
  const filterDict = cf instanceof PDFDict ? cf.lookup(filterName) : undefined;
  const cfm = filterDict instanceof PDFDict ? filterDict.lookup(PDFName.of('CFM')) : undefined;
  if (cfm === PDFName.of('V2')) return 'rc4';
  if (cfm === PDFName.of('AESV2')) return 'aesv2';
  if (cfm === PDFName.of('AESV3')) return 'aesv3';
  return 'identity';
}

/** Reads the document's /Encrypt dictionary, or returns null for an unencrypted PDF. */
export function parseStandardSecurity(doc: PDFDocument): StandardSecurityInfo | null {
  const encryptEntry = doc.context.trailerInfo.Encrypt;
  if (!encryptEntry) return null;
  const encryptDict = doc.context.lookup(encryptEntry);
  if (!(encryptDict instanceof PDFDict)) return null;

  const num = (key: string, fallback: number) => {
    const value = encryptDict.lookup(PDFName.of(key));
    return value instanceof PDFNumber ? value.asNumber() : fallback;
  };
  const filterObj = encryptDict.lookup(PDFName.of('Filter'));
  const filter = filterObj instanceof PDFName ? filterObj.decodeText() : 'Standard';

  const v = num('V', 0);
  const r = num('R', 2);
  let keyLenBytes: number;
  if (v >= 5) keyLenBytes = 32;
  else if (v === 4) keyLenBytes = 16;
  else if (r === 2) keyLenBytes = 5;
  else keyLenBytes = Math.max(5, Math.min(16, Math.floor(num('Length', 128) / 8)));

  let fileId0: Uint8Array = EMPTY;
  const idObj = doc.context.lookup(doc.context.trailerInfo.ID);
  if (idObj instanceof PDFArray && idObj.size() > 0) {
    const firstId = doc.context.lookup(idObj.get(0));
    if (firstId instanceof PDFString || firstId instanceof PDFHexString) {
      fileId0 = firstId.asBytes();
    }
  }

  const metaObj = encryptDict.lookup(PDFName.of('EncryptMetadata'));
  return {
    encryptRef: encryptEntry instanceof PDFRef ? encryptEntry : undefined,
    filter,
    v,
    r,
    keyLenBytes,
    p: num('P', -4) | 0,
    o: lookupBytes(encryptDict, 'O'),
    u: lookupBytes(encryptDict, 'U'),
    oe: lookupBytes(encryptDict, 'OE'),
    ue: lookupBytes(encryptDict, 'UE'),
    fileId0,
    encryptMetadata: !(metaObj instanceof PDFBool && !metaObj.asBoolean()),
    stringMethod: resolveCryptMethod(encryptDict, v, 'StrF'),
    streamMethod: resolveCryptMethod(encryptDict, v, 'StmF'),
  };
}

/** A short human label such as "AES-256" or "RC4 40-bit". */
export function describePdfEncryption(info: StandardSecurityInfo): string {
  if (info.filter !== 'Standard') return `${info.filter} certificate security`;
  const method = info.streamMethod === 'identity' ? info.stringMethod : info.streamMethod;
  if (method === 'aesv3') return 'AES-256';
  if (method === 'aesv2') return 'AES-128';
  return `RC4 ${info.keyLenBytes * 8}-bit`;
}

/** Throws a readable error if this PDF uses encryption these tools cannot handle. */
export function assertSupportedSecurity(info: StandardSecurityInfo): void {
  if (info.filter !== 'Standard') {
    throw new Error(
      `This PDF uses ${info.filter} certificate security, which needs the recipient's digital ID. Only password-protected PDFs can be unlocked here.`,
    );
  }
  const supported =
    (info.v >= 1 && info.v <= 2 && info.r <= 3) ||
    (info.v === 4 && info.r === 4) ||
    (info.v === 5 && (info.r === 5 || info.r === 6));
  if (!supported) {
    throw new Error(`Unsupported PDF encryption (V=${info.v}, R=${info.r}).`);
  }
  if (info.v < 5 && (info.o.length < 32 || info.u.length < 32)) {
    throw new Error('Encrypted PDF security dictionary is incomplete or corrupted.');
  }
}

/**
 * Checks a password against the document's /O and /U entries and returns the file key.
 * RC4/AES-128 passwords are tried as Latin-1 (what the spec and other viewers use) and, for
 * non-ASCII passwords, also as UTF-8 so files from earlier PDFtext builds still unlock.
 */
export async function authenticateStandardPassword(
  info: StandardSecurityInfo,
  password: string,
): Promise<PdfAuthResult | null> {
  assertSupportedSecurity(info);
  if (info.r >= 5) return authenticateAes256Password(password, info);
  // oxlint-disable-next-line no-control-regex -- matches any non-ASCII character
  const encodings: PdfPasswordEncoding[] = /[^\x00-\x7f]/.test(password)
    ? ['latin1', 'utf8']
    : ['latin1'];
  for (const encoding of encodings) {
    const result = authenticateLegacyPassword(password, info, encoding);
    if (result) return result;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Per-object encryption                                                */
/* ------------------------------------------------------------------ */

const AES_SALT = new Uint8Array([0x73, 0x41, 0x6c, 0x54]); // "sAlT"

function objectKey(
  method: CryptMethod,
  fileKey: Uint8Array,
  objNum: number,
  genNum: number,
): Uint8Array {
  if (method === 'aesv3') return fileKey;
  const suffix = new Uint8Array([
    objNum & 0xff,
    (objNum >>> 8) & 0xff,
    (objNum >>> 16) & 0xff,
    genNum & 0xff,
    (genNum >>> 8) & 0xff,
  ]);
  const digest = md5(concatBytes(fileKey, suffix, method === 'aesv2' ? AES_SALT : EMPTY));
  return digest.subarray(0, Math.min(fileKey.length + 5, 16));
}

async function decryptBytes(
  method: CryptMethod,
  fileKey: Uint8Array,
  objNum: number,
  genNum: number,
  data: Uint8Array,
): Promise<Uint8Array> {
  if (method === 'identity') return data;
  const key = objectKey(method, fileKey, objNum, genNum);
  if (method === 'rc4') return rc4(key, data);
  // AES: 16-byte IV followed by whole ciphertext blocks; anything shorter decrypts to nothing.
  const usable = data.length - ((data.length - 16) % 16);
  if (data.length < 32) return EMPTY;
  return aesCbcDecrypt(key, data.subarray(0, 16), data.subarray(16, usable));
}

async function encryptBytes(
  method: CryptMethod,
  fileKey: Uint8Array,
  objNum: number,
  genNum: number,
  data: Uint8Array,
): Promise<Uint8Array> {
  if (method === 'identity') return data;
  const key = objectKey(method, fileKey, objNum, genNum);
  if (method === 'rc4') return rc4(key, data);
  const iv = randomBytes(16);
  return concatBytes(iv, await aesCbcEncrypt(key, iv, data));
}

type ByteTransform = (data: Uint8Array, kind: 'string' | 'stream') => Promise<Uint8Array>;

async function transformObject(obj: PDFObject, transform: ByteTransform): Promise<PDFObject> {
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    return PDFHexString.of(bytesToHex(await transform(obj.asBytes(), 'string')));
  }
  if (obj instanceof PDFRawStream) {
    await transformObject(obj.dict, transform);
    return PDFRawStream.of(obj.dict, await transform(obj.contents, 'stream'));
  }
  if (obj instanceof PDFDict) {
    for (const [key, value] of obj.entries()) {
      obj.set(key, await transformObject(value, transform));
    }
    return obj;
  }
  if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i++) {
      obj.set(i, await transformObject(obj.get(i), transform));
    }
    return obj;
  }
  return obj;
}

function isUnencryptedMetadataStream(obj: PDFObject, encryptMetadata: boolean): boolean {
  return (
    !encryptMetadata &&
    obj instanceof PDFRawStream &&
    obj.dict.lookup(PDFName.of('Type')) === PDFName.of('Metadata')
  );
}

/* ------------------------------------------------------------------ */
/* Decrypting a whole document                                          */
/* ------------------------------------------------------------------ */

const ENDOBJ_KEYWORD = [0x65, 0x6e, 0x64, 0x6f, 0x62, 0x6a]; // "endobj"

/** The private pdf-lib 1.17 PDFParser members the object-stream hook below relies on. */
interface PdfParserInternals {
  context: PDFContext;
  shouldWaitForTick: () => boolean;
  parseIndirectObject: () => Promise<PDFRef>;
  parseIndirectObjectHeader(): PDFRef;
  skipWhitespaceAndComments(): void;
  parseObject(): PDFObject;
  matchKeyword(keyword: number[]): boolean;
}

/**
 * Re-parses an encrypted PDF with a known file key and returns an unencrypted copy that keeps
 * the whole document (bookmarks, forms, attachments, metadata), not just its pages.
 *
 * pdf-lib expands object streams (/ObjStm) while it parses, before anything can decrypt them, so
 * encrypted PDFs that use object streams (most modern files) lose most of their objects in a
 * plain load. This parser instance's object hook mirrors pdf-lib's own
 * PDFParser.parseIndirectObject but decrypts each object stream before expanding it. Objects
 * stored inside an object stream are not individually encrypted, so they are skipped afterwards.
 */
export async function decryptStandardEncryptedPdf(
  bytes: Uint8Array,
  info: StandardSecurityInfo,
  fileKey: Uint8Array,
): Promise<Uint8Array> {
  const fromObjectStreams = new Set<PDFRef>();
  const parser = PDFParser.forBytesWithOptions(bytes);
  const internals = parser as unknown as PdfParserInternals;
  if (
    typeof internals.parseIndirectObjectHeader !== 'function' ||
    typeof internals.parseObject !== 'function' ||
    typeof internals.shouldWaitForTick !== 'function'
  ) {
    throw new Error('Unsupported pdf-lib version: cannot decrypt object streams.');
  }

  internals.parseIndirectObject = async () => {
    const ref = internals.parseIndirectObjectHeader();
    internals.skipWhitespaceAndComments();
    const object = internals.parseObject();
    internals.skipWhitespaceAndComments();
    internals.matchKeyword(ENDOBJ_KEYWORD);

    const type =
      object instanceof PDFRawStream ? object.dict.lookup(PDFName.of('Type')) : undefined;
    if (object instanceof PDFRawStream && type === PDFName.of('ObjStm')) {
      const decrypted = PDFRawStream.of(
        object.dict,
        await decryptBytes(
          info.streamMethod,
          fileKey,
          ref.objectNumber,
          ref.generationNumber,
          object.contents,
        ),
      );
      const context = internals.context;
      const assign = context.assign.bind(context);
      context.assign = (innerRef: PDFRef, innerObj: PDFObject) => {
        fromObjectStreams.add(innerRef);
        assign(innerRef, innerObj);
      };
      try {
        await PDFObjectStreamParser.forStream(
          decrypted,
          internals.shouldWaitForTick,
        ).parseIntoContext();
      } finally {
        delete (context as Partial<PDFContext>).assign;
      }
    } else if (object instanceof PDFRawStream && type === PDFName.of('XRef')) {
      // Cross-reference streams are never encrypted.
      PDFXRefStreamParser.forStream(object).parseIntoContext();
    } else {
      fromObjectStreams.delete(ref);
      internals.context.assign(ref, object);
    }
    return ref;
  };

  const context = await parser.parseDocument();

  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (ref === info.encryptRef || fromObjectStreams.has(ref)) continue;
    if (isUnencryptedMetadataStream(obj, info.encryptMetadata)) continue;
    const decrypted = await transformObject(obj, (data, kind) =>
      decryptBytes(
        kind === 'string' ? info.stringMethod : info.streamMethod,
        fileKey,
        ref.objectNumber,
        ref.generationNumber,
        data,
      ),
    );
    context.assign(ref, decrypted);
  }

  if (info.encryptRef) context.delete(info.encryptRef);
  delete context.trailerInfo.Encrypt;

  const decryptedBytes = await PDFWriter.forContext(context, Infinity).serializeToBuffer();
  const decryptedDoc = await PDFDocument.load(decryptedBytes, { updateMetadata: false });
  return decryptedDoc.save();
}

/* ------------------------------------------------------------------ */
/* Encrypting a whole document                                          */
/* ------------------------------------------------------------------ */

export interface EncryptPdfOptions {
  /** Password needed to open the file; empty for permissions-only encryption. */
  userPassword: string;
  /** Password granting full rights; must differ from userPassword for permissions to apply. */
  ownerPassword: string;
  /** /P flags from buildPermissionFlags(). */
  permissions: number;
  algorithm: PdfEncryptionAlgorithm;
}

/**
 * Encrypts every string and stream of `doc` with the standard security handler and returns the
 * saved bytes. `doc` must be freshly loaded from bytes saved without object streams, so every
 * stream is a raw stream and every object is top-level.
 */
export async function encryptPdfDocument(
  doc: PDFDocument,
  options: EncryptPdfOptions,
): Promise<Uint8Array> {
  const { context } = doc;
  const P = options.permissions | 0;
  const fileId0 = randomBytes(16);
  let fileKey: Uint8Array;
  let method: CryptMethod;
  let encryptDict: PDFDict;

  if (options.algorithm === 'aes-256') {
    // ISO 32000-2 Algorithms 8–10 (revision 6, AES-256)
    method = 'aesv3';
    fileKey = randomBytes(32);
    const userPwd = encodeAes256Password(options.userPassword);
    const ownerPwd = encodeAes256Password(options.ownerPassword);

    const userValidationSalt = randomBytes(8);
    const userKeySalt = randomBytes(8);
    const U = concatBytes(
      await computeAes256Hash(userPwd, userValidationSalt, EMPTY, 6),
      userValidationSalt,
      userKeySalt,
    );
    const UE = await aesCbcEncryptNoPad(
      await computeAes256Hash(userPwd, userKeySalt, EMPTY, 6),
      ZERO_IV,
      fileKey,
    );

    const ownerValidationSalt = randomBytes(8);
    const ownerKeySalt = randomBytes(8);
    const O = concatBytes(
      await computeAes256Hash(ownerPwd, ownerValidationSalt, U, 6),
      ownerValidationSalt,
      ownerKeySalt,
    );
    const OE = await aesCbcEncryptNoPad(
      await computeAes256Hash(ownerPwd, ownerKeySalt, U, 6),
      ZERO_IV,
      fileKey,
    );

    const permsBlock = concatBytes(
      new Uint8Array([
        P & 0xff,
        (P >>> 8) & 0xff,
        (P >>> 16) & 0xff,
        (P >>> 24) & 0xff,
        0xff,
        0xff,
        0xff,
        0xff,
      ]),
      new Uint8Array([0x54, 0x61, 0x64, 0x62]), // "T" (metadata encrypted) + "adb"
      randomBytes(4),
    );
    const Perms = await aesCbcEncryptNoPad(fileKey, ZERO_IV, permsBlock);

    encryptDict = context.obj({
      Filter: 'Standard',
      V: 5,
      R: 6,
      Length: 256,
      CF: { StdCF: { AuthEvent: 'DocOpen', CFM: 'AESV3', Length: 32 } },
      StmF: 'StdCF',
      StrF: 'StdCF',
      P,
      O: PDFHexString.of(bytesToHex(O)),
      U: PDFHexString.of(bytesToHex(U)),
      OE: PDFHexString.of(bytesToHex(OE)),
      UE: PDFHexString.of(bytesToHex(UE)),
      Perms: PDFHexString.of(bytesToHex(Perms)),
    });
    // AES-256 is PDF 2.0 / Adobe extension level 8 to PDF 1.7.
    doc.catalog.set(
      PDFName.of('Extensions'),
      context.obj({ ADBE: { BaseVersion: '1.7', ExtensionLevel: 8 } }),
    );
  } else {
    // ISO 32000-1 Algorithms 2–5 (revision 3, 128-bit RC4)
    method = 'rc4';
    const revision = 3;
    const keyLenBytes = 16;
    const O = computeLegacyOwnerValue(
      options.userPassword,
      options.ownerPassword,
      revision,
      keyLenBytes,
    );
    fileKey = computeLegacyFileKey(
      padPdfPassword(options.userPassword),
      O,
      P,
      fileId0,
      revision,
      keyLenBytes,
    );
    const U = computeLegacyUserValue(fileKey, fileId0, revision);
    encryptDict = context.obj({
      Filter: 'Standard',
      V: 2,
      R: revision,
      Length: 128,
      P,
      O: PDFHexString.of(bytesToHex(O)),
      U: PDFHexString.of(bytesToHex(U)),
    });
  }

  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    const encrypted = await transformObject(obj, (data) =>
      encryptBytes(method, fileKey, ref.objectNumber, ref.generationNumber, data),
    );
    context.assign(ref, encrypted);
  }

  const encryptRef = context.register(encryptDict);
  const idHex = PDFHexString.of(bytesToHex(fileId0));
  context.trailerInfo.Encrypt = encryptRef;
  context.trailerInfo.ID = context.obj([idHex, idHex]);

  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}
