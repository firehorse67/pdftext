/**
 * Whole-document helpers for tools that modify a PDF in place (instead of copying its pages
 * into a new document, which loses bookmarks, forms, attachments and metadata).
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFNull,
  PDFRef,
  PDFStream,
  type PDFObject,
} from '@cantoo/pdf-lib';

function forEachChild(value: PDFObject, visit: (child: PDFObject) => void) {
  if (value instanceof PDFDict) {
    for (const [, child] of value.entries()) visit(child);
  } else if (value instanceof PDFArray) {
    for (let i = 0; i < value.size(); i++) visit(value.get(i));
  } else if (value instanceof PDFStream) {
    visit(value.dict);
  }
}

/**
 * Deletes every indirect object that can't be reached from the trailer (catalog, document
 * info, encryption dictionary). Removes leftovers from incremental updates, deleted pages and
 * orphaned resources while keeping everything the document still uses. Returns the count.
 */
export function removeUnreachableObjects(doc: PDFDocument): number {
  const { context } = doc;
  const reachable = new Set<PDFRef>();
  const pending: PDFRef[] = [];

  const mark = (value: PDFObject | undefined) => {
    if (!value) return;
    if (value instanceof PDFRef) {
      if (!reachable.has(value)) {
        reachable.add(value);
        pending.push(value);
      }
      return;
    }
    forEachChild(value, mark);
  };

  const trailer = context.trailerInfo;
  for (const root of [trailer.Root, trailer.Info, trailer.Encrypt])
    mark(root as PDFObject | undefined);
  while (pending.length > 0) {
    const next = context.lookup(pending.pop() as PDFRef);
    if (next) mark(next);
  }

  let removed = 0;
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reachable.has(ref)) {
      context.delete(ref);
      removed += 1;
    }
  }
  return removed;
}

/**
 * Replaces every reference to `targets` (in any indirect object, at any depth) with null.
 * Used after deleting pages so bookmarks, links and named destinations that pointed at them
 * no longer keep the deleted pages' content inside the file.
 */
export function clearReferencesTo(doc: PDFDocument, targets: ReadonlySet<PDFRef>): number {
  if (targets.size === 0) return 0;
  let cleared = 0;

  const scrub = (value: PDFObject) => {
    if (value instanceof PDFDict) {
      for (const [key, child] of value.entries()) {
        if (child instanceof PDFRef && targets.has(child)) {
          value.set(key, PDFNull);
          cleared += 1;
        } else {
          scrub(child);
        }
      }
    } else if (value instanceof PDFArray) {
      for (let i = 0; i < value.size(); i++) {
        const child = value.get(i);
        if (child instanceof PDFRef && targets.has(child)) {
          value.set(i, PDFNull);
          cleared += 1;
        } else {
          scrub(child);
        }
      }
    } else if (value instanceof PDFStream) {
      scrub(value.dict);
    }
  };

  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!targets.has(ref)) scrub(obj);
  }
  return cleared;
}

/** Refuses PDFs that are still encrypted: editing them without decrypting corrupts them. */
export function assertNotEncrypted(doc: PDFDocument): void {
  if (doc.isEncrypted) {
    throw new Error('This PDF is password-protected. Open it with its password first.');
  }
}
