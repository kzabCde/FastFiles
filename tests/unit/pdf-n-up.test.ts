import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts, degrees } from "pdf-lib";
import { A4_LANDSCAPE, createNUpPdf } from "../../lib/pdf-n-up";

async function fixture(count: number, blankLast = false) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < count; index++) {
    const page = pdf.addPage([595.28, 841.89]);
    if (!(blankLast && index === count - 1)) page.drawText("Page " + (index + 1), { x: 40, y: 700, font, size: 22 });
    if (index === 1) {
      page.setCropBox(10, 20, 500, 700);
      page.setRotation(degrees(90));
    }
  }
  return new File([new Uint8Array(await pdf.save({ addDefaultPage: false }))], "fixture.pdf", { type: "application/pdf" });
}

describe("PDF N-up M01", () => {
  it("places 48 source pages on 24 A4 landscape sheets", async () => {
    const progress: number[] = [];
    const result = await createNUpPdf(await fixture(48), (done, total) => {
      expect(total).toBe(48);
      progress.push(done);
    });
    const pdf = await PDFDocument.load(await result.arrayBuffer());
    expect(result.type).toBe("application/pdf");
    expect(pdf.getPageCount()).toBe(24);
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(A4_LANDSCAPE[0], 2);
    expect(pdf.getPage(0).getHeight()).toBeCloseTo(A4_LANDSCAPE[1], 2);
    expect(progress).toEqual(Array.from({ length: 48 }, (_, i) => i + 1));
  });

  it("keeps an odd final page and accepts a blank page", async () => {
    const result = await createNUpPdf(await fixture(3, true));
    const pdf = await PDFDocument.load(await result.arrayBuffer());
    expect(pdf.getPageCount()).toBe(2);
  });

  it("rejects invalid and empty input", async () => {
    await expect(createNUpPdf(new File(["invalid"], "bad.pdf"))).rejects.toThrow("Unable to open");
    await expect(createNUpPdf(await fixture(0))).rejects.toThrow("no pages");
  });
});
