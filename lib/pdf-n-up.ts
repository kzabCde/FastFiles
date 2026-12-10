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

/** Embed the visible PDF page as vector content, rather than rasterizing it. */
export async function createNUpPdf(
  file: File,
  optionsOrProgress?: Partial<NUpOptions> | NUpProgress,
  progressCallback?: NUpProgress,
): Promise<Blob> {
  const options = resolveNUpOptions(typeof optionsOrProgress === "function" ? undefined : optionsOrProgress);
  const onProgress = typeof optionsOrProgress === "function" ? optionsOrProgress : progressCallback;
  let source: PDFDocument;
  try {
    source = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/encrypt|password/i.test(message)) throw new Error("Password-protected PDFs are not supported.");
    throw new Error("Unable to open this PDF. The file may be corrupted or unsupported.");
  }
  const selected = selectNUpPages(source.getPageCount(), options.pageRange, options.order);
  const geometries = selected.map((index) => pageGeometry(source.getPage(index)));
  const layout = getNUpLayout(options, geometries);
  const output = await PDFDocument.create();
  const total = selected.length;
  const count = options.pagesPerSheet;
  for (let start = 0; start < total; start += count) {
    const sheet = output.addPage([layout.width, layout.height]);
    for (let slot = 0; slot < count && start + slot < total; slot++) {
      const page = source.getPage(selected[start + slot]);
      const geometry = geometries[start + slot];
      const { left, bottom, right, top, rawWidth, rawHeight, rotation } = geometry;
      const fit = fitNUpPage(getNUpCell(layout, slot, options.order), geometry);
      const { x, y, scale } = fit;
      // Blank pages still occupy their slot; pdf-lib cannot embed missing Contents.
      if (page.node.Contents()) {
        const embedded = await output.embedPage(page, { left, bottom, right, top });
        sheet.drawPage(embedded, {
          x: x + (rotation === 180 ? rawWidth * scale : rotation === 270 ? rawHeight * scale : 0),
          y: y + (rotation === 90 ? rawWidth * scale : rotation === 180 ? rawHeight * scale : 0),
          xScale: scale, yScale: scale,
          // PDF /Rotate is clockwise; drawPage rotation is counterclockwise.
          rotate: degrees(-rotation),
        });
      }
      if (options.border) {
        sheet.drawRectangle({ x, y, width: fit.width, height: fit.height, borderWidth: 0.5, borderColor: rgb(0.25, 0.25, 0.25) });
      }
      onProgress?.(start + slot + 1, total);
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  const bytes = await output.save({ useObjectStreams: true });
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}
