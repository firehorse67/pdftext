/**
 * Makes sure a PDF holds only the pages it shows. Copying or deleting pages leaves other pages'
 * content in the file wherever something still refers to it: links, form fields that share a
 * parent, and accessibility tags. Also registers the form fields that came with copied pages.
 */
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObjectCopier,
  PDFRef,
  PDFString,
  type PDFObject,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { removeUnreachableObjects, replaceReferences } from './pdfStructure';

const name = (key: string) => PDFName.of(key);
/** Temporary page number, so a copied link can be pointed back at the copy of its page. */
const PAGE_TAG = name('PDFtextPageTag');

function dictAt(doc: PDFDocument, ref: PDFObject | undefined): PDFDict | undefined {
  const value = ref instanceof PDFRef ? doc.context.lookup(ref) : ref;
  return value instanceof PDFDict ? value : undefined;
}

function arrayAt(dict: PDFDict, key: string): PDFArray | undefined {
  const value = dict.lookup(name(key));
  return value instanceof PDFArray ? value : undefined;
}

function textAt(dict: PDFDict, key: string): string | undefined {
  const value = dict.lookup(name(key));
  return value instanceof PDFString || value instanceof PDFHexString
    ? value.decodeText()
    : undefined;
}

function annotationRefs(page: PDFDict): PDFRef[] {
  return (arrayAt(page, 'Annots')?.asArray() ?? []).filter((a) => a instanceof PDFRef);
}

const isPage = (dict: PDFDict) => dict.lookup(name('Type')) === name('Page');
const isAnnotation = (dict: PDFDict) => dict.has(name('Subtype')) && dict.has(name('Rect'));
const isField = (dict: PDFDict) =>
  dict.lookup(name('Subtype')) === name('Widget') ||
  (!dict.has(name('Subtype')) &&
    (dict.has(name('FT')) || (dict.has(name('T')) && dict.has(name('Kids')))));

/** Numbers the pages of a document whose pages are about to be copied. */
export function tagPages(doc: PDFDocument, firstTag = 0): void {
  doc.getPages().forEach((page, i) => page.node.set(PAGE_TAG, PDFNumber.of(firstTag + i)));
}

/** Carries over the form-wide settings (fonts, default style) that copied fields rely on. */
function copyFormDefaults(src: PDFDocument, dest: PDFDocument, pages: PDFPage[]): void {
  const srcForm = src.catalog.lookup(name('AcroForm'));
  if (!(srcForm instanceof PDFDict)) return;

  const roots = new Set<PDFDict>();
  for (const page of pages) {
    for (const ref of annotationRefs(page.node)) {
      const dict = dictAt(dest, ref);
      if (dict && isField(dict)) roots.add(dictAt(dest, topField(dest, ref)) ?? dict);
    }
  }
  if (roots.size === 0) return;

  const copier = PDFObjectCopier.for(src.context, dest.context);
  for (const key of ['DA', 'Q']) {
    const value = srcForm.get(name(key));
    if (!value) continue;
    for (const root of roots) {
      if (!root.has(name(key))) root.set(name(key), copier.copy(value));
    }
  }

  const form = ensureForm(dest);
  if (srcForm.lookup(name('NeedAppearances')) === PDFBool.True) {
    form.set(name('NeedAppearances'), PDFBool.True);
  }
  const srcResources = srcForm.lookup(name('DR'));
  if (!(srcResources instanceof PDFDict)) return;
  let resources = form.lookup(name('DR'));
  if (!(resources instanceof PDFDict)) {
    resources = dest.context.obj({});
    form.set(name('DR'), resources);
  }
  for (const [category] of srcResources.entries()) {
    const entries = srcResources.lookup(category);
    if (!(entries instanceof PDFDict)) continue;
    let target = (resources as PDFDict).lookup(category);
    if (!(target instanceof PDFDict)) {
      target = dest.context.obj({});
      (resources as PDFDict).set(category, target);
    }
    for (const [key, value] of entries.entries()) {
      if (!(target as PDFDict).has(key)) (target as PDFDict).set(key, copier.copy(value));
    }
  }
}

function ensureForm(doc: PDFDocument): PDFDict {
  const existing = doc.catalog.lookup(name('AcroForm'));
  if (existing instanceof PDFDict) return existing;
  const form = doc.context.obj({ Fields: [] });
  doc.catalog.set(name('AcroForm'), doc.context.register(form));
  return form;
}

function topField(doc: PDFDocument, ref: PDFRef): PDFRef {
  const seen = new Set<PDFRef>();
  let current = ref;
  while (!seen.has(current)) {
    seen.add(current);
    const parent = dictAt(doc, current)?.get(name('Parent'));
    if (!(parent instanceof PDFRef) || !dictAt(doc, parent)) break;
    current = parent;
  }
  return current;
}

/** Copies 0-based pages of `src` (numbered by `tagPages`) onto the end of `dest`. */
export async function appendPages(
  dest: PDFDocument,
  src: PDFDocument,
  indices: number[],
): Promise<void> {
  const pages = await dest.copyPages(src, indices);
  for (const page of pages) dest.addPage(page);
  copyFormDefaults(src, dest, pages);
}

/** Marks accessibility tags that only describe dropped pages, as they can repeat page text. */
function dropStructure(doc: PDFDocument, dropped: ReadonlySet<PDFRef>, targets: Set<PDFRef>) {
  const root = doc.catalog.lookup(name('StructTreeRoot'));
  if (!(root instanceof PDFDict)) return;
  const seen = new Set<PDFDict>();

  // Reports whether anything under `value` lies on a kept or a dropped page.
  const visit = (value: PDFObject | undefined, inherited?: PDFObject) => {
    const result = { kept: false, dropped: false };
    const resolved = value instanceof PDFRef ? doc.context.lookup(value) : value;
    if (resolved instanceof PDFArray) {
      for (const child of resolved.asArray()) {
        const part = visit(child, inherited);
        result.kept ||= part.kept;
        result.dropped ||= part.dropped;
      }
      return result;
    }
    const page = (resolved instanceof PDFDict ? resolved.get(name('Pg')) : undefined) ?? inherited;
    const onDropped = page instanceof PDFRef && dropped.has(page);
    if (!(resolved instanceof PDFDict)) {
      if (resolved) result[onDropped ? 'dropped' : 'kept'] = true;
      return result;
    }
    if (seen.has(resolved)) return result;
    seen.add(resolved);

    const kids = resolved.get(name('K'));
    if (kids) Object.assign(result, visit(kids, page));
    if (!result.kept && !result.dropped) result[onDropped ? 'dropped' : 'kept'] = true;
    if (result.dropped && resolved !== root) {
      for (const key of ['ActualText', 'Alt', 'E', 'T']) resolved.delete(name(key));
      if (!result.kept && value instanceof PDFRef) targets.add(value);
    }
    return result;
  };
  visit(root);
}

export interface PageScopeOptions {
  /** The pages shown, when the page tree was edited directly (pdf-lib caches its own list). */
  pages?: PDFPage[];
  /** Pages deleted from the document itself. */
  deletedPages?: ReadonlySet<PDFRef>;
  /** Objects numbered above this were copied in (0 when the whole document was). */
  copiedAfter?: number;
}

/** Removes everything that belongs to pages the document doesn't show, and fixes up its form. */
export function keepOnlyShownPages(doc: PDFDocument, options: PageScopeOptions = {}): void {
  const { pages = doc.getPages(), deletedPages = new Set<PDFRef>(), copiedAfter = 0 } = options;
  const { context } = doc;
  const isCopied = (ref: PDFRef) => ref.objectNumber > copiedAfter;

  const shown = new Set<PDFRef>();
  const shownByTag = new Map<number, PDFRef>();
  const shownAnnotations = new Set<PDFRef>();
  for (const page of pages) {
    shown.add(page.ref);
    const tag = page.node.get(PAGE_TAG);
    if (tag instanceof PDFNumber && !shownByTag.has(tag.asNumber())) {
      shownByTag.set(tag.asNumber(), page.ref);
    }
    for (const ref of annotationRefs(page.node)) shownAnnotations.add(ref);
  }

  const replacements = new Map<PDFRef, PDFRef>();
  const targets = new Set<PDFRef>(deletedPages);
  const fields: PDFRef[] = [];
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    if (isPage(object)) {
      if (shown.has(ref)) continue;
      const tag = object.get(PAGE_TAG);
      const copy = tag instanceof PDFNumber ? shownByTag.get(tag.asNumber()) : undefined;
      if (copy && isCopied(ref)) {
        replacements.set(ref, copy);
      } else if (isCopied(ref) || deletedPages.has(ref)) {
        targets.add(ref);
        for (const annotation of annotationRefs(object)) {
          if (!shownAnnotations.has(annotation)) targets.add(annotation);
        }
      }
      continue;
    }
    if (isField(object)) fields.push(ref);
    if (
      isCopied(ref) &&
      isAnnotation(object) &&
      !shownAnnotations.has(ref) &&
      object.lookup(name('Subtype')) !== name('Popup')
    ) {
      targets.add(ref);
    }
    // A structure destination would bring in the source document's whole tag tree.
    if (isCopied(ref)) {
      const action = object.lookup(name('A'));
      if (action instanceof PDFDict) action.delete(name('SD'));
      object.delete(name('SD'));
    }
  }

  // Drop the parts of each field that sit on other pages, then fields with nothing left.
  const visited = new Set<PDFRef>();
  const pruneField = (ref: PDFRef): boolean => {
    if (targets.has(ref)) return false;
    if (visited.has(ref)) return true;
    visited.add(ref);
    const field = dictAt(doc, ref);
    if (!field) return false;
    const kids = arrayAt(field, 'Kids');
    if (!kids || kids.size() === 0) {
      // A copied field with no widget of its own belongs to another page.
      if (!isCopied(ref) || isAnnotation(field)) return true;
      targets.add(ref);
      return false;
    }
    const kept = kids.asArray().filter((kid) => !(kid instanceof PDFRef) || pruneField(kid));
    if (kept.length === 0) {
      targets.add(ref);
      return false;
    }
    if (kept.length < kids.size()) field.set(name('Kids'), context.obj(kept));
    return true;
  };
  const roots = new Set(fields.map((ref) => topField(doc, ref)));
  const keptRoots = [...roots].filter(pruneField);

  if (deletedPages.size > 0) dropStructure(doc, deletedPages, targets);
  replaceReferences(doc, targets, replacements);
  updateFormFields(doc, keptRoots.filter(isCopied), targets, deletedPages.size > 0);

  for (const page of pages) page.node.delete(PAGE_TAG);
  removeUnreachableObjects(doc);
}

function updateFormFields(
  doc: PDFDocument,
  copiedRoots: PDFRef[],
  removed: ReadonlySet<PDFRef>,
  pagesDeleted: boolean,
) {
  // A signature can't be valid in a new document, so its appearance stays but not its data.
  const registrable = copiedRoots.filter((ref) => {
    const field = dictAt(doc, ref)!;
    if (field.lookup(name('FT')) === name('Sig') && field.has(name('V'))) {
      field.delete(name('V'));
      return false;
    }
    return textAt(field, 'T') !== undefined;
  });
  if (!(doc.catalog.lookup(name('AcroForm')) instanceof PDFDict) && registrable.length === 0) {
    return;
  }

  const form = ensureForm(doc);
  if (pagesDeleted) form.delete(name('XFA')); // a second copy of every field's value
  for (const key of ['Fields', 'CO']) {
    const list = arrayAt(form, key);
    if (!list) continue;
    const kept = list
      .asArray()
      .filter((item) => item instanceof PDFRef && !removed.has(item) && dictAt(doc, item));
    form.set(name(key), doc.context.obj(kept));
  }

  let list = arrayAt(form, 'Fields');
  if (!list) {
    list = doc.context.obj([]) as PDFArray;
    form.set(name('Fields'), list);
  }
  const existing = new Set(list.asArray());
  const usedNames = new Set<string>();
  for (const item of existing) {
    const field = dictAt(doc, item);
    const fieldName = field && textAt(field, 'T');
    if (fieldName) usedNames.add(fieldName);
  }
  // Fields with the same name share one value, so fields from different files must not clash.
  for (const ref of registrable) {
    if (existing.has(ref)) continue;
    const field = dictAt(doc, ref)!;
    const original = textAt(field, 'T')!;
    let unique = original;
    for (let n = 2; usedNames.has(unique); n++) unique = `${original}_${n}`;
    if (unique !== original) field.set(name('T'), PDFHexString.fromText(unique));
    usedNames.add(unique);
    list.push(ref);
  }
}
