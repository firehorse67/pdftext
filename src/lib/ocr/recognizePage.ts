/** Runs Tesseract on a page image, straightening and turning the page first if needed. */
import type { Page, PSM, Worker } from 'tesseract.js';
import { fitScaleToCanvasLimit } from '../canvasLimits';
import { measureTilt } from './skew';

const AUTO_LAYOUT = '3' as PSM;
const SINGLE_BLOCK = '6' as PSM;

/**
 * The scale `turnCanvas` actually uses: `scale`, or less if the turned image, which is larger
 * than the original when tilted, would otherwise be too big to draw.
 */
export function turnedScale(source: HTMLCanvasElement, degrees: number, scale = 1) {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  return fitScaleToCanvasLimit(
    source.width * cos + source.height * sin,
    source.width * sin + source.height * cos,
    scale,
  );
}

/** Returns a copy of the image turned clockwise by `degrees`, enlarged to fit, on white. */
export function turnCanvas(source: HTMLCanvasElement, degrees: number, requestedScale = 1) {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const scale = turnedScale(source, degrees, requestedScale);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((source.width * cos + source.height * sin) * scale));
  canvas.height = Math.max(1, Math.round((source.width * sin + source.height * cos) * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas unavailable for OCR.');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(radians);
  ctx.scale(scale, scale);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

function tiltOf(source: HTMLCanvasElement, turn: number): number {
  const small = turnCanvas(source, turn, Math.min(1, 1100 / Math.max(source.width, source.height)));
  const { data, width, height } = small
    .getContext('2d')!
    .getImageData(0, 0, small.width, small.height);
  const grey = new Uint8ClampedArray(width * height);
  for (let i = 0; i < grey.length; i++) {
    grey[i] = data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11;
  }
  return measureTilt(grey, width, height);
}

/** How much text was read with confidence; text read sideways doesn't count. */
export function readingScore(page: Pick<Page, 'blocks'>): number {
  return (page.blocks ?? [])
    .flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines))
    .filter(({ baseline: b }) => Math.abs(b.y1 - b.y0) <= Math.abs(b.x1 - b.x0))
    .flatMap((line) => line.words)
    .filter((word) => word.confidence >= 75 && /[\p{L}\p{N}]{2}|\p{Lo}/u.test(word.text))
    .reduce((total, word) => total + word.text.length, 0);
}

/** Whether most of what was read is upright and confident. */
export function isWellRead(page: Pick<Page, 'blocks' | 'text'>): boolean {
  const length = page.text.replace(/\s/g, '').length;
  return length > 0 && readingScore(page) >= length * 0.5;
}

export interface RecognizedImage {
  page: Page;
  /** Size of the straightened image that word positions refer to. */
  width: number;
  height: number;
  /** Pixels in that image per pixel of the original. */
  scale: number;
}

export async function recognizeCanvas(
  worker: Worker,
  source: HTMLCanvasElement,
): Promise<RecognizedImage> {
  const read = async (turn: number, scale = 1): Promise<RecognizedImage> => {
    const angle = turn - tiltOf(source, turn);
    const imageScale = turnedScale(source, angle, scale);
    const image = angle === 0 && imageScale === 1 ? source : turnCanvas(source, angle, imageScale);
    const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
    return { page: data, width: image.width, height: image.height, scale: imageScale };
  };

  await worker.setParameters({ tessedit_pageseg_mode: AUTO_LAYOUT });
  const upright = await read(0);
  if (isWellRead(upright.page)) return upright;

  // Little was read: see if the page is sideways or upside down, on a smaller, faster image.
  let best = { turn: 0, score: readingScore(upright.page) };
  for (const turn of [180, 90, 270]) {
    const trial = await read(turn, 0.5);
    const score = readingScore(trial.page);
    if (score > best.score * 1.2 + 5) best = { turn, score };
    if (best.turn === turn && isWellRead(trial.page)) break;
  }
  const result = best.turn === 0 ? upright : await read(best.turn);
  if (result.page.text.trim()) return result;

  // Automatic layout can find nothing on a page with very little text.
  await worker.setParameters({ tessedit_pageseg_mode: SINGLE_BLOCK });
  return read(0);
}
