import { PDFDocument, degrees, rgb, type PDFPage } from "pdf-lib";
import { fitNUpPage, getNUpCell, getNUpLayout, resolveNUpOptions, selectNUpPages, type NUpOptions } from "./pdf-n-up-layout";

export const A4_LANDSCAPE = [841.89, 595.28] as const;
export type NUpProgress = (done: number, total: number) => void;

function pageGeometry(page: PDFPage) {
  const crop = page.getCropBox();
  const media = page.getMediaBox();
  const left = Math.max(crop.x, media.x);
  const bottom = Math.max(crop.y, media.y);
  const right = Math.min(crop.x + crop.width, media.x + media.width);
  const top = Math.min(crop.y + crop.height, media.y + media.height);
  const rawWidth = right - left;
  const rawHeight = top - bottom;
  if (!(rawWidth > 0 && rawHeight > 0 && Number.isFinite(rawWidth) && Number.isFinite(rawHeight))) throw new Error("Invalid PDF page bounds.");
  const rotation = ((page.getRotation().angle % 360) + 360) % 360;
  if (![0, 90, 180, 270].includes(rotation)) throw new Error("Unsupported PDF page rotation.");
  const sideways = rotation === 90 || rotation === 270;
  return { left, bottom, right, top, rawWidth, rawHeight, rotation, width: sideways ? rawHeight : rawWidth, height: sideways ? rawWidth : rawHeight };
}

export type NUpSource = PDFDocument;
export type NUpPlan = {
  source: NUpSource;
  options: NUpOptions;
  layout: ReturnType<typeof getNUpLayout>;
  selected: number[];
  geometries: ReturnType<typeof pageGeometry>[];
  sheetCount: number;
};

export async function prepareNUpSource(file: File): Promise<NUpSource> {
  let source: PDFDocument;
  try {
    source = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/encrypt|password/i.test(message)) throw new Error("Password-protected PDFs are not supported.");
    throw new Error("Unable to open this PDF. The file may be corrupted or unsupported.");
  }
  if (!source.getPageCount()) throw new Error("The PDF has no pages.");
  return source;
}

export function planNUp(source: NUpSource, input: Partial<NUpOptions> = {}): NUpPlan {
  const options = resolveNUpOptions(input);
  const selected = selectNUpPages(source.getPageCount(), options.pageRange, options.order);
  const geometries = selected.map((index) => pageGeometry(source.getPage(index)));
  const layout = getNUpLayout(options, geometries);
  return { source, options, selected, geometries, layout, sheetCount: Math.ceil(selected.length / options.pagesPerSheet) };
}

export function getNUpSheetIndices(plan: NUpPlan, sheetIndex: number): number[] {
  if (!Number.isInteger(sheetIndex) || sheetIndex < 0 || sheetIndex >= plan.sheetCount) throw new Error("Invalid sheet number.");
  const start = sheetIndex * plan.options.pagesPerSheet;
  return plan.selected.slice(start, start + plan.options.pagesPerSheet);
}

/** Same vector sheet builder for preview and complete export. */
async function appendNUpSheet(output: PDFDocument, plan: NUpPlan, sheetIndex: number, onProgress?: NUpProgress) {
  const { source, options, layout, geometries, selected } = plan;
  const indices = getNUpSheetIndices(plan, sheetIndex);
  const start = sheetIndex * options.pagesPerSheet;
  const sheet = output.addPage([layout.width, layout.height]);
  for (let slot = 0; slot < indices.length; slot++) {
    const page = source.getPage(indices[slot]);
    const geometry = geometries[start + slot];
    const { left, bottom, right, top, rawWidth, rawHeight, rotation } = geometry;
    const fit = fitNUpPage(getNUpCell(layout, slot, options.order), geometry);
    const { x, y, scale } = fit;
    if (page.node.Contents()) {
      const embedded = await output.embedPage(page, { left, bottom, right, top });
      sheet.drawPage(embedded, {
        x: x + (rotation === 180 ? rawWidth * scale : rotation === 270 ? rawHeight * scale : 0),
        y: y + (rotation === 90 ? rawWidth * scale : rotation === 180 ? rawHeight * scale : 0),
        xScale: scale, yScale: scale,
        rotate: degrees(-rotation),
      });
    }
    if (options.border) {
      sheet.drawRectangle({ x, y, width: fit.width, height: fit.height, borderWidth: 0.5, borderColor: rgb(0.25, 0.25, 0.25) });
    }
    onProgress?.(start + slot + 1, selected.length);
  }
}

/** Generate just the selected output sheet, not the entire document. */
export async function createNUpPreviewPdf(plan: NUpPlan, sheetIndex: number): Promise<Uint8Array> {
  const output = await PDFDocument.create();
  await appendNUpSheet(output, plan, sheetIndex);
  return output.save({ useObjectStreams: true });
}

/** Embed visible PDF page content without rasterizing the export. */
export async function createNUpPdf(
  file: File,
  optionsOrProgress?: Partial<NUpOptions> | NUpProgress,
  progressCallback?: NUpProgress,
): Promise<Blob> {
  const options = typeof optionsOrProgress === "function" ? undefined : optionsOrProgress;
  const onProgress = typeof optionsOrProgress === "function" ? optionsOrProgress : progressCallback;
  const plan = planNUp(await prepareNUpSource(file), options);
  const output = await PDFDocument.create();
  for (let sheetIndex = 0; sheetIndex < plan.sheetCount; sheetIndex++) {
    await appendNUpSheet(output, plan, sheetIndex, onProgress);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  const bytes = await output.save({ useObjectStreams: true });
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}
