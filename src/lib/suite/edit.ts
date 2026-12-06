/** Edit PDF: text replacement, added text, highlights, whiteout, stamps and form filling. */
import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  type PDFField,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
  StandardFonts,
  rgb,
} from '@cantoo/pdf-lib';
import { drawInDisplaySpace } from './displaySpace';
import { parseHexColor, toArrayBuffer } from './shared';
import { TextFonts } from './textFonts';

export type PdfEditFontFamily = 'helvetica' | 'times' | 'courier';
export type PdfStampPreset = 'check' | 'cross' | 'approved' | 'draft' | 'confidential';

export interface PdfEditOperation {
  id: string;
  pageNumber: number;
  kind: 'replace-text' | 'add-text' | 'highlight' | 'whiteout' | 'stamp' | 'image';
  xPt: number;
  yFromTopPt: number;
  widthPt: number;
  heightPt: number;
  text?: string;
  originalText?: string;
  fontSizePt?: number;
  fontFamily?: PdfEditFontFamily;
  isBold?: boolean;
  colorHex?: string;
  backgroundColorHex?: string;
  opacity?: number;
  stampPreset?: PdfStampPreset;
  imageBytes?: Uint8Array;
  imageMimeType?: 'image/png' | 'image/jpeg';
}

export interface PdfFormFieldInfo {
  name: string;
  type: 'text' | 'checkbox' | 'dropdown' | 'option-list' | 'radio';
  value: string | boolean;
  options?: string[];
}

export interface EditPdfOptions {
  operations: PdfEditOperation[];
  formFieldValues?: Record<string, string | boolean>;
  flattenFormFields?: boolean;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Sets a form field, skipping values that haven't changed so untouched fields stay as they are. */
async function fillFormField(field: PDFField, value: string | boolean, fonts: TextFonts) {
  if (field instanceof PDFTextField && typeof value === 'string') {
    if ((field.getText() ?? '') === value) return;
    const text = await fonts.prepare(value, 'The new text');
    field.setText(text);
    fonts.updateFieldAppearance(field, text);
  } else if (field instanceof PDFCheckBox && typeof value === 'boolean') {
    if (field.isChecked() === value) return;
    if (value) field.check();
    else field.uncheck();
  } else if (typeof value === 'string' && value.trim().length > 0) {
    if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      if (field.getSelected()[0] === value) return;
      // Lists show every option; dropdowns only the selected one.
      const shown = field instanceof PDFOptionList ? field.getOptions().join('\n') : value;
      const text = await fonts.prepare(shown, 'The selected option');
      field.select(value);
      fonts.updateFieldAppearance(field, text);
    } else if (field instanceof PDFRadioGroup) {
      if (field.getSelected() !== value) field.select(value);
    }
  }
}

/**
 * Inspects interactive AcroForm fields embedded inside a PDF document.
 */
export async function inspectPdfFormFields(
  buffer: ArrayBuffer | Uint8Array,
): Promise<PdfFormFieldInfo[]> {
  const doc = await PDFDocument.load(toArrayBuffer(buffer), { ignoreEncryption: true });
  const result: PdfFormFieldInfo[] = [];

  try {
    const form = doc.getForm();
    for (const field of form.getFields()) {
      const name = field.getName();
      if (field instanceof PDFTextField) {
        result.push({ name, type: 'text', value: field.getText() ?? '' });
      } else if (field instanceof PDFCheckBox) {
        result.push({ name, type: 'checkbox', value: field.isChecked() });
      } else if (field instanceof PDFDropdown) {
        result.push({
          name,
          type: 'dropdown',
          value: field.getSelected()[0] ?? '',
          options: field.getOptions(),
        });
      } else if (field instanceof PDFOptionList) {
        result.push({
          name,
          type: 'option-list',
          value: field.getSelected()[0] ?? '',
          options: field.getOptions(),
        });
      } else if (field instanceof PDFRadioGroup) {
        result.push({
          name,
          type: 'radio',
          value: field.getSelected() ?? '',
          options: field.getOptions(),
        });
      }
    }
  } catch {
    return [];
  }

  return result;
}

/**
 * Applies overlay text replacements, new text boxes, highlights, whiteout patches,
 * vector stamps, image inserts, and AcroForm field fills/flattening to a PDF.
 */
export async function editPdfBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: EditPdfOptions,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(toArrayBuffer(buffer), { ignoreEncryption: true });
  const pages = doc.getPages();

  const helvetica = await doc.embedFont(StandardFonts.Helvetica);
  const helveticaBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const times = await doc.embedFont(StandardFonts.TimesRoman);
  const timesBold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const courier = await doc.embedFont(StandardFonts.Courier);
  const courierBold = await doc.embedFont(StandardFonts.CourierBold);

  const pickFont = (family?: PdfEditFontFamily, isBold?: boolean) => {
    if (family === 'times') return isBold ? timesBold : times;
    if (family === 'courier') return isBold ? courierBold : courier;
    return isBold ? helveticaBold : helvetica;
  };

  const fonts = new TextFonts(doc, helvetica);
  const formFieldValues = options.formFieldValues ?? {};
  if (Object.keys(formFieldValues).length > 0) {
    for (const field of doc.getForm().getFields()) {
      const name = field.getName();
      if (!(name in formFieldValues)) continue;
      try {
        await fillFormField(field, formFieldValues[name], fonts);
      } catch (err) {
        throw new Error(`Couldn't fill the form field "${name}". ${errorMessage(err)}`, {
          cause: err,
        });
      }
    }
  }
  if (options.flattenFormFields) {
    try {
      doc.getForm().flatten();
    } catch (err) {
      throw new Error(
        `Couldn't flatten this PDF's form. Turn off flattening to save it. ${errorMessage(err)}`,
        { cause: err },
      );
    }
  }

  for (const op of options.operations) {
    const targetPage = pages[op.pageNumber - 1];
    if (!targetPage) continue;
    await drawInDisplaySpace(targetPage, async ({ width: pageW, height: pageH }) => {
      const safeX = Math.max(0, Math.min(pageW - 4, op.xPt));
      const safeW = Math.max(4, op.widthPt);
      const safeH = Math.max(4, op.heightPt);
      const pdfY = Math.max(0, pageH - op.yFromTopPt - safeH);

      if (op.kind === 'whiteout') {
        const { r, g, b } = parseHexColor(op.backgroundColorHex ?? '#ffffff');
        targetPage.drawRectangle({
          x: safeX,
          y: pdfY,
          width: safeW,
          height: safeH,
          color: rgb(r, g, b),
          opacity: 1,
        });
      } else if (op.kind === 'highlight') {
        const { r, g, b } = parseHexColor(op.colorHex ?? '#fde047');
        targetPage.drawRectangle({
          x: safeX,
          y: pdfY,
          width: safeW,
          height: safeH,
          color: rgb(r, g, b),
          opacity: op.opacity ?? 0.38,
        });
      } else if (op.kind === 'replace-text') {
        const fontSize = Math.max(6, Math.min(72, op.fontSizePt ?? 12));
        const descenderPad = Math.max(2, fontSize * 0.25);
        const bg = parseHexColor(op.backgroundColorHex ?? '#ffffff');
        targetPage.drawRectangle({
          x: Math.max(0, safeX - 2),
          y: Math.max(0, pdfY - descenderPad),
          width: Math.max(8, safeW + 4),
          height: Math.max(8, safeH + descenderPad + 2),
          color: rgb(bg.r, bg.g, bg.b),
          opacity: 1,
        });

        const cleanText = await fonts.prepare(
          op.text ?? '',
          `Text on page ${op.pageNumber}`,
          op.isBold,
        );
        if (cleanText.trim().length > 0) {
          const font = pickFont(op.fontFamily, op.isBold);
          const fg = parseHexColor(op.colorHex ?? '#0f172a');
          const lines = cleanText.split('\n');
          const lineHeight = fontSize * 1.25;
          const firstBaselineY = Math.max(2, pdfY);

          lines.forEach((line, idx) => {
            const baselineY = firstBaselineY - idx * lineHeight;
            if (baselineY < 2) return;
            fonts.drawLine(targetPage, line, {
              bold: op.isBold,
              x: safeX,
              y: baselineY,
              size: fontSize,
              font,
              color: rgb(fg.r, fg.g, fg.b),
            });
          });
        }
      } else if (op.kind === 'add-text') {
        const cleanText = await fonts.prepare(
          op.text ?? '',
          `Text on page ${op.pageNumber}`,
          op.isBold,
        );
        if (!cleanText.trim()) return;
        const fontSize = Math.max(6, Math.min(72, op.fontSizePt ?? 12));
        const font = pickFont(op.fontFamily, op.isBold);
        const fg = parseHexColor(op.colorHex ?? '#0f172a');
        const lines = cleanText.split('\n');
        const lineHeight = fontSize * 1.25;

        if (op.backgroundColorHex) {
          const bg = parseHexColor(op.backgroundColorHex);
          const measuredMaxW = lines.reduce(
            (max, line) => Math.max(max, fonts.widthOf(line, font, fontSize, op.isBold)),
            0,
          );
          const boxW = Math.max(safeW, measuredMaxW + 8);
          const boxH = Math.max(safeH, lines.length * lineHeight + 6);
          targetPage.drawRectangle({
            x: Math.max(0, safeX - 3),
            y: Math.max(0, pageH - op.yFromTopPt - boxH),
            width: boxW,
            height: boxH,
            color: rgb(bg.r, bg.g, bg.b),
            opacity: 1,
          });
        }

        lines.forEach((line, idx) => {
          const baselineY = pageH - op.yFromTopPt - fontSize - idx * lineHeight;
          if (baselineY < 2) return;
          fonts.drawLine(targetPage, line, {
            bold: op.isBold,
            x: safeX,
            y: baselineY,
            size: fontSize,
            font,
            color: rgb(fg.r, fg.g, fg.b),
          });
        });
      } else if (op.kind === 'stamp') {
        const preset = op.stampPreset ?? 'check';
        const defaultHex =
          preset === 'check' || preset === 'approved'
            ? '#00bd00'
            : preset === 'cross' || preset === 'confidential'
              ? '#dc2626'
              : '#d97706';
        const { r, g, b } = parseHexColor(op.colorHex ?? defaultHex);
        const color = rgb(r, g, b);
        const thickness = Math.max(2.2, Math.min(safeW, safeH) * 0.12);

        if (preset === 'check') {
          targetPage.drawLine({
            start: { x: safeX + safeW * 0.18, y: pdfY + safeH * 0.45 },
            end: { x: safeX + safeW * 0.42, y: pdfY + safeH * 0.2 },
            thickness,
            color,
          });
          targetPage.drawLine({
            start: { x: safeX + safeW * 0.42, y: pdfY + safeH * 0.2 },
            end: { x: safeX + safeW * 0.85, y: pdfY + safeH * 0.78 },
            thickness,
            color,
          });
        } else if (preset === 'cross') {
          targetPage.drawLine({
            start: { x: safeX + safeW * 0.2, y: pdfY + safeH * 0.2 },
            end: { x: safeX + safeW * 0.8, y: pdfY + safeH * 0.8 },
            thickness,
            color,
          });
          targetPage.drawLine({
            start: { x: safeX + safeW * 0.8, y: pdfY + safeH * 0.2 },
            end: { x: safeX + safeW * 0.2, y: pdfY + safeH * 0.8 },
            thickness,
            color,
          });
        } else {
          const label = preset.toUpperCase();
          const badgeSize = Math.max(8, Math.min(18, Math.round(safeH * 0.48)));
          const textW = helveticaBold.widthOfTextAtSize(label, badgeSize);
          const boxW = Math.max(safeW, textW + 18);
          const boxH = Math.max(safeH, badgeSize + 12);
          const boxY = Math.max(0, pageH - op.yFromTopPt - boxH);

          targetPage.drawRectangle({
            x: safeX,
            y: boxY,
            width: boxW,
            height: boxH,
            color,
            opacity: 0.12,
            borderColor: color,
            borderWidth: 1.8,
          });
          targetPage.drawText(label, {
            x: safeX + (boxW - textW) / 2,
            y: boxY + (boxH - badgeSize) / 2 + 2,
            size: badgeSize,
            font: helveticaBold,
            color,
          });
        }
      } else if (op.kind === 'image' && op.imageBytes) {
        const embeddedImg =
          op.imageMimeType === 'image/jpeg'
            ? await doc.embedJpg(op.imageBytes)
            : await doc.embedPng(op.imageBytes);
        targetPage.drawImage(embeddedImg, {
          x: safeX,
          y: pdfY,
          width: Math.max(12, safeW),
          height: Math.max(12, safeH),
        });
      }
    });
  }

  return doc.save();
}
