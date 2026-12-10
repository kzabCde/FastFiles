import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { createNUpPreviewPdf, exportNUpPlan, planNUp, prepareNUpSource, type NUpExportProgress } from "../../lib/pdf-n-up";
import { nUpFilename } from "../../lib/pdf-n-up-export";

async function fixture(count: number) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < count; i++) {
    const page = pdf.addPage([595.28, 841.89]);
    page.drawText("Page " + (i + 1), { font, size: 14, x: 30, y: 700 });
  }
  return new File([new Uint8Array(await pdf.save())], "fixture.pdf", { type: "application/pdf" });
}

describe("PDF N-up M04 export", () => {
  it("reuses the prepared source for a larger document with monotonic progress", async () => {
    const source = await prepareNUpSource(await fixture(121));
    const plan = planNUp(source, { pagesPerSheet: 8 });
    const progress: NUpExportProgress[] = [];
    const output = await exportNUpPlan(plan, { onProgress: (value) => progress.push(value) });
    const result = await PDFDocument.load(await output.arrayBuffer());
    expect(result.getPageCount()).toBe(16);
    expect(output.type).toBe("application/pdf");
    expect(progress.filter((value) => value.phase === "placing").map((value) => value.done)).toEqual(Array.from({ length: 121 }, (_, i) => i + 1));
    expect(progress.at(-2)).toEqual({ phase: "saving", done: 121, total: 121 });
    expect(progress.at(-1)).toEqual({ phase: "complete", done: 121, total: 121 });
    expect(source.getPageCount()).toBe(121);
    const preview = await PDFDocument.load(await createNUpPreviewPdf(plan, 15));
    expect(preview.getPage(0).getSize()).toEqual(result.getPage(15).getSize());
  }, 30000);

  it("rejects a pre-aborted export and preview", async () => {
    const plan = planNUp(await prepareNUpSource(await fixture(3)));
    const controller = new AbortController();
    controller.abort();
    await expect(exportNUpPlan(plan, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    await expect(createNUpPreviewPdf(plan, 0, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("cancels during placement, emits no completion and allows retry with the same source", async () => {
    const plan = planNUp(await prepareNUpSource(await fixture(17)), { pagesPerSheet: 8 });
    const controller = new AbortController();
    const progress: NUpExportProgress[] = [];
    await expect(exportNUpPlan(plan, { signal: controller.signal, onProgress: (value) => {
      progress.push(value);
      if (value.done === 3) controller.abort();
    } })).rejects.toMatchObject({ name: "AbortError" });
    expect(progress.map((value) => value.done)).toEqual([1, 2, 3]);
    const retry = await exportNUpPlan(plan);
    expect((await PDFDocument.load(await retry.arrayBuffer())).getPageCount()).toBe(3);
  });

  it("cancels at final serialization without a partial result", async () => {
    const plan = planNUp(await prepareNUpSource(await fixture(5)));
    const controller = new AbortController();
    const phases: string[] = [];
    await expect(exportNUpPlan(plan, { signal: controller.signal, onProgress: (value) => {
      phases.push(value.phase);
      if (value.phase === "saving") controller.abort();
    } })).rejects.toMatchObject({ name: "AbortError" });
    expect(phases).not.toContain("complete");
  });

  it("generates a safe filename with an explicit layout suffix", () => {
    expect(nUpFilename("report.PDF", 2)).toBe("report-2up.pdf");
    expect(nUpFilename("รายงาน.pdf", 4)).toBe("รายงาน-4up.pdf");
    expect(nUpFilename("a/b.pdf", 6)).toBe("a-b-6up.pdf");
    expect(nUpFilename("a".repeat(300) + ".pdf", 16)).toHaveLength(180);
    expect(nUpFilename("a".repeat(300) + ".pdf", 16)).toMatch(/-16up\.pdf$/);
  });
});
