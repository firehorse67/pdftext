/**
 * Safari on iPads and iPhones won't draw on a canvas of more than 16,777,216 pixels
 * (4096 × 4096): the canvas stays blank, with no error. Every page or photo drawn on a
 * canvas is kept a little under that, on every device, so results don't depend on the browser.
 */
export const MAX_CANVAS_PIXELS = 16_000_000;

/**
 * Returns `scale`, reduced if needed so that a `width` × `height` image drawn at that scale
 * stays within `maxPixels`.
 */
export function fitScaleToCanvasLimit(
  width: number,
  height: number,
  scale: number,
  maxPixels = MAX_CANVAS_PIXELS,
): number {
  const pixels = Math.ceil(width * scale) * Math.ceil(height * scale);
  if (!(pixels > maxPixels)) return scale;
  // Round down a touch, so rounding the canvas size up can't take it back over the limit.
  return scale * Math.sqrt(maxPixels / pixels) * 0.999;
}
