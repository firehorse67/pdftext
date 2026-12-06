/**
 * Fonts for text the tools add to PDFs. The built-in PDF fonts only cover Western European
 * characters, so other text uses embedded fonts, loaded from the app the first time they're
 * needed and cut down to the characters used:
 * - Liberation Sans: other Latin alphabets, Greek and Cyrillic
 * - Droid Sans Fallback: Chinese and Japanese
 * - Nanum Gothic: Korean
 */
import {
  type Color,
  PDFDict,
  type PDFDocument,
  PDFDropdown,
  type PDFField,
  type PDFFont,
  PDFHexString,
  PDFName,
  PDFOptionList,
  type PDFOperator,
  type PDFPage,
  PDFStream,
  PDFTextField,
  type PDFWidgetAnnotation,
  defaultDropdownAppearanceProvider,
  defaultOptionListAppearanceProvider,
  defaultTextFieldAppearanceProvider,
  degrees,
  setFontAndSize,
  showText,
} from '@cantoo/pdf-lib';

const FONT_FILES = {
  sans: '/pdfjs/standard_fonts/LiberationSans-Regular.ttf',
  sansBold: '/pdfjs/standard_fonts/LiberationSans-Bold.ttf',
  cjk: '/fonts/DroidSansFallbackFull.ttf',
  korean: '/fonts/NanumGothic.ttf',
};

type FontKey = keyof typeof FONT_FILES;

interface EmbeddedFont {
  font: PDFFont;
  characters: Set<number>;
}

interface TextRun {
  text: string;
  font: PDFFont;
}

async function fetchFont(path: string): Promise<Uint8Array> {
  try {
    const response = await fetch(new URL(path, self.location.href));
    // A missing file comes back as the app's HTML page.
    if (!response.ok || response.headers.get('Content-Type')?.includes('text/html')) {
      throw new Error(`HTTP ${response.status}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  } catch (err) {
    throw new Error(
      "Couldn't load the font for this text. Fonts are downloaded from the app's own server the first time they're needed, so check that it is running and try again.",
      { cause: err },
    );
  }
}

let readFontFile = fetchFont;
const fontFiles = new Map<string, Promise<Uint8Array>>();

/** Lets tests, which have no server, read the font files from disk. */
export function setFontFileReader(reader: (path: string) => Promise<Uint8Array>): void {
  readFontFile = reader;
  fontFiles.clear();
}

function loadFontFile(path: string): Promise<Uint8Array> {
  let file = fontFiles.get(path);
  if (!file) {
    file = readFontFile(path);
    fontFiles.set(path, file);
    file.catch(() => fontFiles.delete(path)); // allow a retry
  }
  return file;
}

function fallbackFor(char: string): FontKey | null {
  if (/\p{Script=Hangul}/u.test(char)) return 'korean';
  if (
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}　-㏿＀-￯]/u.test(char)
  ) {
    return 'cjk';
  }
  return null;
}

function cleanText(input: string): string {
  return (
    input
      .normalize('NFC')
      .replace(/\r\n?/g, '\n')
      .replace(/\t/g, '    ')
      .replace(/[  -  ]/g, ' ')
      .replace(/[‐‑−]/g, '-')
      .replace(/️/g, '')
      // oxlint-disable-next-line no-control-regex -- invisible characters, dropped on purpose
      .replace(/[\x00-\x09\x0B-\x1F\x7F-\x9F­​-‏⁠﻿]/g, '')
  );
}

export class TextFonts {
  private readonly builtIn: Set<number>;
  private readonly embedded = new Map<FontKey, EmbeddedFont>();

  /** `standardFont` is any built-in text font; they all cover the same characters. */
  constructor(
    private readonly doc: PDFDocument,
    private readonly standardFont: PDFFont,
  ) {
    this.builtIn = new Set(standardFont.getCharacterSet());
  }

  /**
   * Cleans up text and loads the fonts it needs; call before drawing it. Throws, naming the
   * characters, if any can't be shown. `where` starts the message, e.g. "The watermark text".
   */
  async prepare(input: string, where: string, bold = false): Promise<string> {
    const text = cleanText(input);
    const missing = new Set<string>();
    for (const char of new Set(text)) {
      if (char === '\n' || this.builtIn.has(char.codePointAt(0)!)) continue;
      // Combining marks need positioning that pdf-lib doesn't do.
      if (/\p{M}/u.test(char) || !(await this.loadFontFor(char, bold))) missing.add(char);
    }
    if (missing.size > 0) {
      throw new Error(
        `${where} contains characters that aren't supported: ${[...missing].slice(0, 12).join(' ')}. Replace or remove them and try again.`,
      );
    }
    return text;
  }

  widthOf(line: string, font: PDFFont, size: number, bold = false): number {
    return this.split(line, font, bold).reduce(
      (width, run) => width + run.font.widthOfTextAtSize(run.text, size),
      0,
    );
  }

  /** Draws one line of prepared text, using `font` unless the line needs an embedded font. */
  drawLine(
    page: PDFPage,
    line: string,
    options: {
      x: number;
      y: number;
      size: number;
      font: PDFFont;
      color: Color;
      bold?: boolean;
      opacity?: number;
      rotationDeg?: number;
    },
  ): void {
    const { size, font, color, opacity, bold = false, rotationDeg = 0 } = options;
    const angle = (rotationDeg * Math.PI) / 180;
    let offset = 0;
    for (const run of this.split(line, font, bold)) {
      page.drawText(run.text, {
        x: options.x + offset * Math.cos(angle),
        y: options.y + offset * Math.sin(angle),
        size,
        font: run.font,
        color,
        opacity,
        rotate: degrees(rotationDeg),
      });
      offset += run.font.widthOfTextAtSize(run.text, size);
    }
  }

  /** Redraws a form field whose prepared text the built-in fonts can't show. */
  updateFieldAppearance(field: PDFField, text: string): void {
    if (this.isBuiltIn(text)) return; // pdf-lib draws it correctly on save

    // pdf-lib draws a field with a single font. Give it one that measures mixed text correctly,
    // then swap each piece of text it draws for the equivalent runs in the real fonts.
    const drawn = new Map<unknown, string>();
    const font: PDFFont = Object.create(this.standardFont, {
      widthOfTextAtSize: {
        value: (line: string, size: number) =>
          this.widthOf(cleanText(line), this.standardFont, size),
      },
      encodeText: {
        value: (line: string) => {
          const placeholder = PDFHexString.of('');
          drawn.set(placeholder, cleanText(line));
          return placeholder;
        },
      },
    });
    const usedFonts = new Set<PDFFont>();
    const swapText = (operators: PDFOperator[]): PDFOperator[] => {
      let size = 0;
      return operators.flatMap((operator) => {
        const fontSize = /^\/\S+ (\S+) Tf$/.exec(operator.toString());
        if (fontSize) size = Number(fontSize[1]);
        const line = drawn.get((operator as unknown as { args?: unknown[] }).args?.[0]);
        if (line === undefined) return [operator];
        const runs = this.split(line, this.standardFont, false);
        return runs.flatMap((run) => {
          usedFonts.add(run.font);
          return [setFontAndSize(run.font.name, size), showText(run.font.encodeText(run.text))];
        });
      });
    };

    if (field instanceof PDFTextField) {
      field.updateAppearances(font, (f, widget) =>
        swapText(defaultTextFieldAppearanceProvider(f, widget, font) as PDFOperator[]),
      );
    } else if (field instanceof PDFDropdown) {
      field.updateAppearances(font, (f, widget) =>
        swapText(defaultDropdownAppearanceProvider(f, widget, font) as PDFOperator[]),
      );
    } else if (field instanceof PDFOptionList) {
      field.updateAppearances(font, (f, widget) =>
        swapText(defaultOptionListAppearanceProvider(f, widget, font) as PDFOperator[]),
      );
    } else {
      return;
    }
    for (const widget of field.acroField.getWidgets()) this.addFontResources(widget, usedFonts);
  }

  private addFontResources(widget: PDFWidgetAnnotation, fonts: Set<PDFFont>): void {
    const normal = widget.getAppearances()?.normal;
    const stream = normal && this.doc.context.lookup(normal);
    if (!(stream instanceof PDFStream)) return;
    const resources = stream.dict.lookup(PDFName.of('Resources'), PDFDict);
    const fontDict = resources.lookup(PDFName.of('Font'), PDFDict);
    for (const font of fonts) fontDict.set(PDFName.of(font.name), font.ref);
  }

  private isBuiltIn(text: string): boolean {
    return Array.from(text).every((c) => c === '\n' || this.builtIn.has(c.codePointAt(0)!));
  }

  /** Splits a line by font. Lines the built-in fonts can't show use embedded fonts throughout. */
  private split(line: string, font: PDFFont, bold: boolean): TextRun[] {
    if (this.isBuiltIn(line)) return [{ text: line, font }];
    const runs: TextRun[] = [];
    for (const char of line) {
      const code = char.codePointAt(0)!;
      const sans = this.embedded.get(bold ? 'sansBold' : 'sans');
      const fallback = fallbackFor(char);
      const other = fallback ? this.embedded.get(fallback) : undefined;
      const charFont = [sans, other].find((e) => e?.characters.has(code))?.font ?? font;
      const last = runs[runs.length - 1];
      if (last?.font === charFont) last.text += char;
      else runs.push({ text: char, font: charFont });
    }
    return runs;
  }

  private async loadFontFor(char: string, bold: boolean): Promise<boolean> {
    const code = char.codePointAt(0)!;
    if ((await this.embed(bold ? 'sansBold' : 'sans')).characters.has(code)) return true;
    const fallback = fallbackFor(char);
    return fallback !== null && (await this.embed(fallback)).characters.has(code);
  }

  private async embed(key: FontKey): Promise<EmbeddedFont> {
    const existing = this.embedded.get(key);
    if (existing) return existing;
    const [{ default: fontkit }, bytes] = await Promise.all([
      import('@cantoo/fontkit'),
      loadFontFile(FONT_FILES[key]),
    ]);
    this.doc.registerFontkit(fontkit);
    const font = await this.doc.embedFont(bytes, { subset: true, features: { liga: false } });
    const entry = { font, characters: new Set(font.getCharacterSet()) };
    this.embedded.set(key, entry);
    return entry;
  }
}
