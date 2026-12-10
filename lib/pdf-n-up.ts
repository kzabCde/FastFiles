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
export type NUpInput = { source: NUpSource; name?: string };
export type NUpPageRef = { fileIndex: number; pageIndex: number; globalIndex: number; name?: string };
export type NUpPlan = {
  sources: readonly NUpInput[];
  pages: NUpPageRef[];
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
  return planNUpSources([{ source }], input);
}

/** Global page indices follow file order; never build an intermediate merged PDF. */
export function planNUpSources(sources: readonly NUpInput[], input: Partial<NUpOptions> = {}): NUpPlan {
  const options = resolveNUpOptions(input);
  const pages: NUpPageRef[] = [];
  sources.forEach(({ source, name }, fileIndex) => {
    for (let pageIndex = 0; pageIndex < source.getPageCount(); pageIndex++) {
      pages.push({ fileIndex, pageIndex, globalIndex: pages.length, name });
    }
  });
  const selected = selectNUpPages(pages.length, options.pageRange, options.order);
  const geometries = selected.map((index) => {
    const page = pages[index];
    return pageGeometry(sources[page.fileIndex].source.getPage(page.pageIndex));
  });
  const layout = getNUpLayout(options, geometries);
  return { sources, pages, options, selected, geometries, layout, sheetCount: Math.ceil(selected.length / options.pagesPerSheet) };
}

export function getNUpSheetIndices(plan: NUpPlan, sheetIndex: number): number[] {
  if (!Number.isInteger(sheetIndex) || sheetIndex < 0 || sheetIndex >= plan.sheetCount) throw new Error("Invalid sheet number.");
  const start = sheetIndex * plan.options.pagesPerSheet;
  return plan.selected.slice(start, start + plan.options.pagesPerSheet);
}

export type NUpExportProgress = { phase: "placing" | "saving" | "complete"; done: number; total: number };
export type NUpExportControl = { signal?: AbortSignal; onProgress?: (progress: NUpExportProgress) => void };

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("PDF creation cancelled.", "AbortError");
}

function yieldToBrowser() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** Batch embedded pages per sheet to share copied resources within the batch. */
async function appendNUpSheet(output: PDFDocument, plan: NUpPlan, sheetIndex: number, control: NUpExportControl = {}) {
  const { sources, options, layout, geometries, selected } = plan;
  const { signal, onProgress } = control;
  checkAbort(signal);
  const indices = getNUpSheetIndices(plan, sheetIndex);
  const start = sheetIndex * options.pagesPerSheet;
  const sheet = output.addPage([layout.width, layout.height]);
  const refs = indices.map((index) => plan.pages[index]);
  const pages = refs.map((ref) => sources[ref.fileIndex].source.getPage(ref.pageIndex));
  // pdf-lib requires pages in a single embedPages call to share a document context.
  const groups = new Map<NUpSource, number[]>();
  pages.forEach((page, slot) => {
    if (!page.node.Contents()) return;
    const source = sources[refs[slot].fileIndex].source;
    const slots = groups.get(source) ?? [];
    slots.push(slot);
    groups.set(source, slots);
  });
  const embedded = new Map<number, Awaited<ReturnType<PDFDocument["embedPage"]>>>();
  for (const slots of groups.values()) {
    checkAbort(signal);
    const items = await output.embedPages(slots.map((slot) => pages[slot]), slots.map((slot) => {
      const { left, bottom, right, top } = geometries[start + slot];
      return { left, bottom, right, top };
    }));
    slots.forEach((slot, index) => embedded.set(slot, items[index]));
  }
  checkAbort(signal);
  for (let slot = 0; slot < indices.length; slot++) {
    checkAbort(signal);
    const geometry = geometries[start + slot];
    const { rawWidth, rawHeight, rotation } = geometry;
    const fit = fitNUpPage(getNUpCell(layout, slot, options.order), geometry);
    const { x, y, scale } = fit;
    const item = embedded.get(slot);
    if (item) {
      // Embed now, so page progress includes the actual embedding work.
      await item.embed();
      checkAbort(signal);
      sheet.drawPage(item, {
        x: x + (rotation === 180 ? rawWidth * scale : rotation === 270 ? rawHeight * scale : 0),
        y: y + (rotation === 90 ? rawWidth * scale : rotation === 180 ? rawHeight * scale : 0),
        xScale: scale, yScale: scale,
        rotate: degrees(-rotation),
      });
    }
    if (options.border) {
      sheet.drawRectangle({ x, y, width: fit.width, height: fit.height, borderWidth: 0.5, borderColor: rgb(0.25, 0.25, 0.25) });
    }
    onProgress?.({ phase: "placing", done: start + slot + 1, total: selected.length });
    // Yield during large grids, including a partially filled final sheet.
    if ((slot + 1) % 4 === 0) await yieldToBrowser();
  }
  checkAbort(signal);
}

/** Generate just the selected output sheet, not the entire document. */
export async function createNUpPreviewPdf(plan: NUpPlan, sheetIndex: number, signal?: AbortSignal): Promise<Uint8Array> {
  checkAbort(signal);
  const output = await PDFDocument.create();
  await appendNUpSheet(output, plan, sheetIndex, { signal });
  const bytes = await output.save({ useObjectStreams: true, objectsPerTick: 25 });
  checkAbort(signal);
  return bytes;
}

/** Reuse the prepared plan from the preview and keep output vector-based. */
export async function exportNUpPlan(plan: NUpPlan, control: NUpExportControl = {}): Promise<Blob> {
  const { signal, onProgress } = control;
  checkAbort(signal);
  const total = plan.selected.length;
  const output = await PDFDocument.create();
  for (let sheetIndex = 0; sheetIndex < plan.sheetCount; sheetIndex++) {
    await appendNUpSheet(output, plan, sheetIndex, control);
    await yieldToBrowser();
    checkAbort(signal);
  }
  onProgress?.({ phase: "saving", done: total, total });
  await yieldToBrowser();
  checkAbort(signal);
  // pdf-lib writes in cooperative batches; its serializer cannot be interrupted mid-call.
  const bytes = await output.save({ useObjectStreams: true, objectsPerTick: 25 });
  checkAbort(signal);
  const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
  if (!blob.size) throw new Error("The generated PDF is empty.");
  onProgress?.({ phase: "complete", done: total, total });
  return blob;
}

/** Compatibility with M01/M02 callers, including the legacy progress callback. */
export async function createNUpPdf(
  file: File | readonly File[],
  optionsOrProgress?: Partial<NUpOptions> | NUpProgress,
  progressCallback?: NUpProgress,
): Promise<Blob> {
  const options = typeof optionsOrProgress === "function" ? undefined : optionsOrProgress;
  const onProgress = typeof optionsOrProgress === "function" ? optionsOrProgress : progressCallback;
  const files = file instanceof File ? [file] : file;
  const sources: NUpInput[] = [];
  for (const item of files) sources.push({ source: await prepareNUpSource(item), name: item.name });
  const plan = planNUpSources(sources, options);
  return exportNUpPlan(plan, { onProgress: (progress) => {
    if (progress.phase === "placing") onProgress?.(progress.done, progress.total);
  } });
}
