/** Measures how far a page's lines of text are tilted. */

const MAX_TILT = 12;

/** Marks pixels darker than their surroundings, so shadows and dark backgrounds don't count. */
function findInk(grey: Uint8ClampedArray, width: number, height: number): number[] {
  const stride = width + 1;
  const sums = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += grey[y * width + x];
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row;
    }
  }
  const reach = Math.max(4, Math.round(Math.max(width, height) / 60));
  const ink: number[] = [];
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - reach);
    const bottom = Math.min(height, y + reach + 1);
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - reach);
      const right = Math.min(width, x + reach + 1);
      const total =
        sums[bottom * stride + right] -
        sums[top * stride + right] -
        sums[bottom * stride + left] +
        sums[top * stride + left];
      const mean = total / ((bottom - top) * (right - left));
      if (grey[y * width + x] < mean * 0.82) ink.push(x, y);
    }
  }
  return ink;
}

/**
 * Returns the tilt of the text in degrees, positive when lines run downhill, or 0 when the page
 * is straight or has no clear lines. Text lines up into the sharpest rows at the right angle.
 */
export function measureTilt(grey: Uint8ClampedArray, width: number, height: number): number {
  const ink = findInk(grey, width, height);
  if (ink.length < 400) return 0;
  const rows = new Float64Array(height + width * 2);

  const sharpness = (degrees: number) => {
    const slope = Math.tan((degrees * Math.PI) / 180);
    rows.fill(0);
    for (let i = 0; i < ink.length; i += 2) {
      rows[Math.round(ink[i + 1] - ink[i] * slope) + width]++;
    }
    let score = 0;
    for (let i = 1; i < rows.length; i++) score += (rows[i] - rows[i - 1]) ** 2;
    return score;
  };
  const search = (from: number, to: number, step: number) => {
    let best = { degrees: 0, score: -1 };
    for (let degrees = from; degrees <= to + 1e-9; degrees += step) {
      const score = sharpness(degrees);
      if (score > best.score) best = { degrees, score };
    }
    return best;
  };

  const coarse = search(-MAX_TILT, MAX_TILT, 0.5);
  const fine = search(coarse.degrees - 0.5, coarse.degrees + 0.5, 0.1);
  const isClear = Math.abs(fine.degrees) < MAX_TILT && fine.score > sharpness(0) * 1.1;
  return isClear && Math.abs(fine.degrees) >= 0.25 ? fine.degrees : 0;
}
