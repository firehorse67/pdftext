const ENCRYPT_KEY = new TextEncoder().encode('/Encrypt');

/**
 * Fast byte scan: an encrypted PDF names its /Encrypt dictionary in the trailer or the
 * cross-reference stream dictionary, which are never compressed. False positives are possible
 * (the bytes could appear elsewhere); callers confirm by parsing.
 */
export function mayBeEncrypted(bytes: Uint8Array): boolean {
  const first = ENCRYPT_KEY[0];
  outer: for (let i = bytes.indexOf(first); i !== -1; i = bytes.indexOf(first, i + 1)) {
    for (let j = 1; j < ENCRYPT_KEY.length; j++) {
      if (bytes[i + j] !== ENCRYPT_KEY[j]) continue outer;
    }
    return true;
  }
  return false;
}
