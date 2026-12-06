/**
 * "Display space": a page as viewers show it, after rotation and cropping, in points with the
 * origin at the bottom left. Tools place things where the user sees them, so they should use
 * this rather than `page.getSize()`, which ignores /Rotate, /CropBox and box offsets.
 */
import {
  PDFName,
  PDFNumber,
  concatTransformationMatrix,
  popGraphicsState,
  pushGraphicsState,
  type PDFPage,
} from '@cantoo/pdf-lib';

export type Matrix = [number, number, number, number, number, number];

export interface DisplaySpace {
  width: number;
  height: number;
  /** Maps display space to the page's own coordinates. */
  toPage: Matrix;
}

function edges(box: { x: number; y: number; width: number; height: number }) {
  return {
    left: Math.min(box.x, box.x + box.width),
    bottom: Math.min(box.y, box.y + box.height),
    right: Math.max(box.x, box.x + box.width),
    top: Math.max(box.y, box.y + box.height),
  };
}

export function getDisplaySpace(page: PDFPage): DisplaySpace {
  // Same rule as pdf.js, which draws the previews: the crop box clipped to the media box.
  const media = edges(page.getMediaBox());
  const crop = edges(page.getCropBox());
  let left = Math.max(media.left, crop.left);
  let bottom = Math.max(media.bottom, crop.bottom);
  let right = Math.min(media.right, crop.right);
  let top = Math.min(media.top, crop.top);
  if (right <= left || top <= bottom) ({ left, bottom, right, top } = media);

  const userUnit = page.node.lookup(PDFName.of('UserUnit'));
  const unit = userUnit instanceof PDFNumber && userUnit.asNumber() > 0 ? userUnit.asNumber() : 1;
  const s = 1 / unit;
  const width = (right - left) * unit;
  const height = (top - bottom) * unit;

  switch (((page.getRotation().angle % 360) + 360) % 360) {
    case 90:
      return { width: height, height: width, toPage: [0, s, -s, 0, right, bottom] };
    case 180:
      return { width, height, toPage: [-s, 0, 0, -s, right, top] };
    case 270:
      return { width: height, height: width, toPage: [0, -s, s, 0, left, top] };
    default:
      return { width, height, toPage: [s, 0, 0, s, left, bottom] };
  }
}

type Rect = [x1: number, y1: number, x2: number, y2: number];

function normalizeRect(x1: number, y1: number, x2: number, y2: number): Rect {
  return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
}

export function rectToPage([x1, y1, x2, y2]: Rect, [a, b, c, d, e, f]: Matrix): Rect {
  return normalizeRect(
    a * x1 + c * y1 + e,
    b * x1 + d * y1 + f,
    a * x2 + c * y2 + e,
    b * x2 + d * y2 + f,
  );
}

export function rectFromPage([x1, y1, x2, y2]: Rect, [a, b, c, d, e, f]: Matrix): Rect {
  const det = a * d - b * c;
  const x = (px: number, py: number) => (d * (px - e) - c * (py - f)) / det;
  const y = (px: number, py: number) => (a * (py - f) - b * (px - e)) / det;
  return normalizeRect(x(x1, y1), y(x1, y1), x(x2, y2), y(x2, y2));
}

/** Runs `draw` with the page's drawing methods working in display space. */
export async function drawInDisplaySpace(
  page: PDFPage,
  draw: (space: DisplaySpace) => void | Promise<void>,
): Promise<void> {
  const space = getDisplaySpace(page);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...space.toPage));
  await draw(space);
  page.pushOperators(popGraphicsState());
}
