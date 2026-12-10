import { describe, expect, it } from "vitest";
import { PDFDocument, degrees, PDFName, PDFDict } from "pdf-lib";
import { createNUpPdf, createNUpPreviewPdf, getNUpSheetIndices, planNUp, prepareNUpSource } from "../../lib/pdf-n-up";

async function fixture(count = 5) {
  const source = await PDFDocument.create();
  for (let i = 0; i < count; i++) {
    const page = source.addPage(i % 2 ? [600, 400] : [400, 600]);
    if (i !== count - 1) page.drawRectangle({ x: 20, y: 30, width: 30 + i, height: 40 });
    if (i === 1) { page.setCropBox(20, 30, 500, 300); page.setRotation(degrees(90)); }
  }
  return new File([new Uint8Array(await source.save())], "preview.pdf", { type: "application/pdf" });
}

function xObjects(pdf: PDFDocument, index: number) {
  const resources = pdf.getPage(index).node.Resources();
  return resources?.lookupMaybe(PDFName.of("XObject"), PDFDict)?.keys().length ?? 0;
}

describe("PDF N-up M03 shared preview", () => {
  it("plans all selected pages once and keeps the odd final sheet", async () => {
    const plan = planNUp(await prepareNUpSource(await fixture()), {});
    expect(plan.sheetCount).toBe(3);
    expect(getNUpSheetIndices(plan, 0)).toEqual([0, 1]);
    expect(getNUpSheetIndices(plan, 2)).toEqual([4]);
    expect(() => getNUpSheetIndices(plan, 3)).toThrow("Invalid sheet");
    const last = await PDFDocument.load(await createNUpPreviewPdf(plan, 2));
    expect(last.getPageCount()).toBe(1);
    expect(xObjects(last, 0)).toBe(0);
  });

  it("preview and export use the same sheet size and vector resource count", async () => {
    const file = await fixture(9);
    const options = { pagesPerSheet: 4, orientation: "auto", order: "reverse", border: true, pageRange: "1-8" } as const;
    const plan = planNUp(await prepareNUpSource(file), options);
    expect(getNUpSheetIndices(plan, 0)).toEqual([7, 6, 5, 4]);
    expect(getNUpSheetIndices(plan, 1)).toEqual([3, 2, 1, 0]);
    const full = await PDFDocument.load(await (await createNUpPdf(file, options)).arrayBuffer());
    expect(full.getPageCount()).toBe(2);
    for (let index = 0; index < plan.sheetCount; index++) {
      const preview = await PDFDocument.load(await createNUpPreviewPdf(plan, index));
      expect(preview.getPageCount()).toBe(1);
      expect(preview.getPage(0).getSize()).toEqual(full.getPage(index).getSize());
      expect(xObjects(preview, 0)).toBe(xObjects(full, index));
      expect(xObjects(preview, 0)).toBe(4);
    }
  });

  it("reuses a prepared source for new settings without modifying the page count", async () => {
    const source = await prepareNUpSource(await fixture(7));
    const first = planNUp(source, { pagesPerSheet: 2 });
    const next = planNUp(source, { pagesPerSheet: 6, order: "vertical", marginMm: 12 });
    await createNUpPreviewPdf(first, 0);
    await createNUpPreviewPdf(next, 0);
    expect(source.getPageCount()).toBe(7);
    expect(first.sheetCount).toBe(4);
    expect(next.sheetCount).toBe(2);
    await expect(createNUpPreviewPdf(next, -1)).rejects.toThrow("Invalid sheet");
  });
});
