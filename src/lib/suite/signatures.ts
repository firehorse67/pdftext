/** Detects digital signatures, which any re-save by these tools would invalidate. */
import { PDFArray, PDFDict, PDFDocument, PDFName } from '@cantoo/pdf-lib';

export interface PdfSignatureInfo {
  /** Signature fields that actually carry a signature value. */
  signatureCount: number;
  /** A certification (DocMDP) signature restricts which changes are allowed at all. */
  isCertified: boolean;
}

const NO_SIGNATURES: PdfSignatureInfo = { signatureCount: 0, isCertified: false };

/**
 * Counts signed signature fields in the AcroForm tree (field type /Sig with a /V value,
 * inheriting /FT from parent fields). Never throws: unreadable files report no signatures.
 */
export async function inspectDigitalSignatures(
  buffer: ArrayBuffer | Uint8Array,
): Promise<PdfSignatureInfo> {
  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false });
    const acroForm = doc.catalog.lookup(PDFName.of('AcroForm'));
    let signatureCount = 0;

    const visit = (fields: unknown, inheritedType: PDFName | undefined, depth: number) => {
      if (!(fields instanceof PDFArray) || depth > 32) return;
      for (let i = 0; i < fields.size(); i++) {
        const field = fields.lookup(i);
        if (!(field instanceof PDFDict)) continue;
        const ownType = field.lookup(PDFName.of('FT'));
        const type = ownType instanceof PDFName ? ownType : inheritedType;
        if (type === PDFName.of('Sig') && field.lookup(PDFName.of('V')) instanceof PDFDict) {
          signatureCount += 1;
        }
        visit(field.lookup(PDFName.of('Kids')), type, depth + 1);
      }
    };
    if (acroForm instanceof PDFDict) visit(acroForm.lookup(PDFName.of('Fields')), undefined, 0);

    const perms = doc.catalog.lookup(PDFName.of('Perms'));
    const isCertified = perms instanceof PDFDict && perms.has(PDFName.of('DocMDP'));
    return { signatureCount, isCertified };
  } catch {
    return NO_SIGNATURES;
  }
}
