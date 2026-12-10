import { PDFDocument, degrees } from "pdf-lib";

export const A4_LANDSCAPE = [841.89, 595.28] as const;
export type NUpProgress = (done: number, total: number) => void;

/** Embed the visible PDF page as vector content, rather than rasterizing it. */
export async function createNUpPdf(file: File, onProgress?: NUpProgress): Promise<Blob> {
  let source: PDFDocument;
  try {
    source = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/encrypt|password/i.test(message)) throw new Error("Password-protected PDFs are not supported.");
    throw new Error("Unable to open this PDF. The file may be corrupted or unsupported.");
  }
  const total = source.getPageCount();
  if (!total) throw new Error("The PDF has no pages.");
  const output = await PDFDocument.create();
  const [width, height] = A4_LANDSCAPE;
  const margin = 5 * 72 / 25.4;
  const gap = margin;
  const cellWidth = (width - 2 * margin - gap) / 2;
  const cellHeight = height - 2 * margin;
  for (let start = 0; start < total; start += 2) {
    const sheet = output.addPage([width, height]);
    for (let slot = 0; slot < 2 && start + slot < total; slot++) {
      const page = source.getPage(start + slot);
      const crop = page.getCropBox();
      const media = page.getMediaBox();
      const left = Math.max(crop.x, media.x);
      const bottom = Math.max(crop.y, media.y);
      const right = Math.min(crop.x + crop.width, media.x + media.width);
      const top = Math.min(crop.y + crop.height, media.y + media.height);
      const rawWidth = right - left;
      const rawHeight = top - bottom;
      if (!(rawWidth > 0 && rawHeight > 0)) throw new Error("Invalid PDF page bounds.");
      const rotation = ((page.getRotation().angle % 360) + 360) % 360;
      if (![0, 90, 180, 270].includes(rotation)) throw new Error("Unsupported PDF page rotation.");
      // PDF /Rotate is clockwise; drawPage rotation is counterclockwise.
      const sideways = rotation === 90 || rotation === 270;
      const visibleWidth = sideways ? rawHeight : rawWidth;
      const visibleHeight = sideways ? rawWidth : rawHeight;
      const scale = Math.min(cellWidth / visibleWidth, cellHeight / visibleHeight);
      const x = margin + slot * (cellWidth + gap) + (cellWidth - visibleWidth * scale) / 2;
      const y = margin + (cellHeight - visibleHeight * scale) / 2;
      // Blank pages still occupy their slot; pdf-lib cannot embed missing Contents.
      if (page.node.Contents()) {
        const embedded = await output.embedPage(page, { left, bottom, right, top });
        sheet.drawPage(embedded, {
          x: x + (rotation === 180 ? rawWidth * scale : rotation === 270 ? rawHeight * scale : 0),
          y: y + (rotation === 90 ? rawWidth * scale : rotation === 180 ? rawHeight * scale : 0),
          xScale: scale,
          yScale: scale,
          rotate: degrees(-rotation),
        });
      }
      onProgress?.(start + slot + 1, total);
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  const bytes = await output.save({ useObjectStreams: true });
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}
