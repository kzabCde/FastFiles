import { describe, expect, it } from "vitest";
import { PDFDocument, PDFDict, PDFName, StandardFonts, degrees } from "pdf-lib";
import { createNUpPdf, createNUpPreviewPdf, exportNUpPlan, getNUpSheetIndices, planNUpSources, prepareNUpSource } from "../../lib/pdf-n-up";

async function fixture(name: string, count: number, rotated = false) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(rotated ? StandardFonts.Courier : StandardFonts.Helvetica);
  for (let i = 0; i < count; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(name + " " + (i + 1), { font, x: 30, y: 600 });
    if (rotated) page.setRotation(degrees(90));
  }
  return new File([new Uint8Array(await doc.save())], name + ".pdf", { type: "application/pdf" });
}

function resources(doc: PDFDocument, page: number) {
  return doc.getPage(page).node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict)?.keys().length;
}

describe("multi-file N-up", () => {
  it("crosses document contexts without dropping pages and preserves preview/export consistency", async () => {
    const a = await fixture("A", 3), b = await fixture("B", 2, true);
    const sources = [{ name: a.name, source: await prepareNUpSource(a) }, { name: b.name, source: await prepareNUpSource(b) }];
    const plan = planNUpSources(sources);
    expect(plan.sheetCount).toBe(3);
    expect(getNUpSheetIndices(plan, 1).map((i) => plan.pages[i])).toEqual([
      { fileIndex: 0, pageIndex: 2, globalIndex: 2, name: "A.pdf" },
      { fileIndex: 1, pageIndex: 0, globalIndex: 3, name: "B.pdf" },
    ]);
    const preview = await PDFDocument.load(await createNUpPreviewPdf(plan, 1));
    const result = await PDFDocument.load(await (await exportNUpPlan(plan)).arrayBuffer());
    expect(result.getPageCount()).toBe(3);
    expect(resources(result, 1)).toBe(2);
    expect(resources(preview, 0)).toBe(2);
    expect(resources(result, 2)).toBe(1);
    expect(preview.getPage(0).getSize()).toEqual(result.getPage(1).getSize());
  });
  it("applies ranges and reverse order globally and keeps legacy file input", async () => {
    const a = await fixture("A", 3), b = await fixture("B", 2);
    const sources = [{ name: a.name, source: await prepareNUpSource(a) }, { name: b.name, source: await prepareNUpSource(b) }];
    const plan = planNUpSources([sources[1], sources[0]], { pageRange: "2-4", order: "reverse" });
    expect(plan.selected.map((i) => [plan.pages[i].name, plan.pages[i].pageIndex + 1])).toEqual([["A.pdf", 2], ["A.pdf", 1], ["B.pdf", 2]]);
    expect((await PDFDocument.load(await (await createNUpPdf([a, b])).arrayBuffer())).getPageCount()).toBe(3);
    expect((await PDFDocument.load(await (await createNUpPdf(a)).arrayBuffer())).getPageCount()).toBe(2);
    expect(() => planNUpSources([])).toThrow("no pages");
  });
});
