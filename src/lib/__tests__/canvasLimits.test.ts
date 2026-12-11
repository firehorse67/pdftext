import { describe, expect, it } from 'vitest';
import { fitScaleToCanvasLimit, MAX_CANVAS_PIXELS } from '../canvasLimits';

const pixelsAt = (width: number, height: number, scale: number) =>
  Math.ceil(width * scale) * Math.ceil(height * scale);

describe('fitScaleToCanvasLimit', () => {
  it('keeps the scale for pages that fit', () => {
    // A4 at 300 dpi is about 8.7 million pixels.
    expect(fitScaleToCanvasLimit(595, 842, 300 / 72)).toBe(300 / 72);
  });

  it.each([
    ['A3 at 400 dpi', 842, 1191, 400 / 72],
    ['a poster at 3×', 2384, 3370, 3],
    ['a very long, narrow page', 200, 14400, 4],
  ])('reduces the scale for %s', (_name, width, height, scale) => {
    const fitted = fitScaleToCanvasLimit(width, height, scale);
    expect(fitted).toBeLessThan(scale);
    expect(pixelsAt(width, height, fitted)).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    // Only as much as needed.
    expect(pixelsAt(width, height, fitted)).toBeGreaterThan(MAX_CANVAS_PIXELS * 0.99);
  });

  it('stays under the limit for rounded sizes', () => {
    for (let width = 4000; width < 4100; width += 7) {
      const fitted = fitScaleToCanvasLimit(width, width * 1.3, 1);
      expect(pixelsAt(width, width * 1.3, fitted)).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    }
  });
});
