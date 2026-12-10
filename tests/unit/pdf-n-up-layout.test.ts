import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { createNUpPdf } from "../../lib/pdf-n-up";
import { DEFAULT_NUP_OPTIONS, NUP_COUNTS, NUP_PAPER_MM, fitNUpPage, getNUpCell, getNUpLayout, mmToPt, resolveNUpOptions, selectNUpPages } from "../../lib/pdf-n-up-layout";

describe("PDF N-up M02 layout", () => {
  it.each(NUP_COUNTS)("fits %i slots in both orientations with margins and gaps", (pagesPerSheet) => {
    for (const orientation of ["portrait", "landscape"] as const) {
      const layout = getNUpLayout({ pagesPerSheet, orientation });
      expect(layout.columns * layout.rows).toBe(pagesPerSheet);
      expect(layout.width > layout.height).toBe(orientation === "landscape");
      const cells = Array.from({ length: pagesPerSheet }, (_, slot) => getNUpCell(layout, slot));
      expect(new Set(cells.map(({ x, y }) => x + "," + y)).size).toBe(pagesPerSheet);
      for (const cell of cells) {
        expect(cell.x).toBeGreaterThanOrEqual(layout.margin - 0.001);
        expect(cell.y).toBeGreaterThanOrEqual(layout.margin - 0.001);
        expect(cell.x + cell.width).toBeLessThanOrEqual(layout.width - layout.margin + 0.001);
        expect(cell.y + cell.height).toBeLessThanOrEqual(layout.height - layout.margin + 0.001);
      }
      for (let i = 0; i < cells.length; i++) {
        for (let j = i + 1; j < cells.length; j++) {
          const a = cells[i], b = cells[j];
          expect(a.x + a.width <= b.x + 0.001 || b.x + b.width <= a.x + 0.001 || a.y + a.height <= b.y + 0.001 || b.y + b.height <= a.y + 0.001).toBe(true);
        }
      }
    }
  });

  it("keeps horizontal and vertical ordering distinct and supports reverse across sheets", () => {
    const layout = getNUpLayout({ pagesPerSheet: 6 });
    const first = getNUpCell(layout, 0);
    const horizontal = getNUpCell(layout, 1, "horizontal");
    const vertical = getNUpCell(layout, 1, "vertical");
    expect(horizontal.x - first.x - first.width).toBeCloseTo(layout.gap);
    expect(horizontal.y).toBe(first.y);
    expect(vertical.x).toBe(first.x);
    expect(first.y - vertical.y - vertical.height).toBeCloseTo(layout.gap);
    expect(selectNUpPages(12, "6, 1-3, 2, 9-11", "reverse")).toEqual([10, 9, 8, 5, 2, 1, 0]);
    expect(selectNUpPages(3)).toEqual([0, 1, 2]);
    expect(selectNUpPages(6, "5-3")).toEqual([2, 3, 4]);
  });

  it.each(Object.entries(NUP_PAPER_MM))("uses the correct paper size for %s", (paper, dimensions) => {
    const layout = getNUpLayout({ paper: paper as keyof typeof NUP_PAPER_MM, orientation: "portrait" });
    expect(layout.width).toBeCloseTo(mmToPt(dimensions[0]));
    expect(layout.height).toBeCloseTo(mmToPt(dimensions[1]));
  });

  it("supports custom size, zero spacing, fit and deterministic auto orientation", () => {
    const custom = getNUpLayout({ paper: "custom", customWidthMm: 250, customHeightMm: 350, orientation: "portrait", marginMm: 0, gapMm: 0 });
    expect(custom.width).toBeCloseTo(mmToPt(250));
    expect(custom.height).toBeCloseTo(mmToPt(350));
    const fit = fitNUpPage({ x: 10, y: 20, width: 200, height: 200 }, { width: 100, height: 200 });
    expect(fit).toEqual({ x: 60, y: 20, width: 100, height: 200, scale: 1 });
    expect(getNUpLayout({ orientation: "auto" }, [{ width: 210, height: 297 }]).orientation).toBe("landscape");
    expect(getNUpLayout({ orientation: "auto" }, [{ width: 297, height: 210 }]).orientation).toBe("portrait");
    expect(resolveNUpOptions()).toEqual(DEFAULT_NUP_OPTIONS);
  });

  it("rejects invalid range, dimensions and non-fitting spacing", () => {
    for (const range of ["0", "1,99", "2x", "1,,2", "1.5", "1-2-3"]) expect(() => selectNUpPages(8, range)).toThrow();
    expect(() => getNUpLayout({ paper: "custom", customWidthMm: 0 })).toThrow();
    expect(() => getNUpLayout({ gapMm: -1 })).toThrow();
    expect(() => getNUpLayout({ marginMm: NaN })).toThrow();
    expect(() => getNUpLayout({ paper: "a5", marginMm: 100 })).toThrow();
  });

  it.each(NUP_COUNTS)("exports selected pages at %i-up", async (pagesPerSheet) => {
    const source = await PDFDocument.create();
    for (let index = 0; index < 19; index++) source.addPage([400, 600]).drawRectangle({ x: 20, y: 20, width: 20 + index, height: 30 });
    const file = new File([new Uint8Array(await source.save())], "layout.pdf", { type: "application/pdf" });
    const progress: number[] = [];
    const result = await createNUpPdf(file, { pagesPerSheet, paper: "a3", orientation: "portrait", order: "vertical", pageRange: "2-18", border: true }, (done, total) => {
      expect(total).toBe(17);
      progress.push(done);
    });
    const pdf = await PDFDocument.load(await result.arrayBuffer());
    expect(pdf.getPageCount()).toBe(Math.ceil(17 / pagesPerSheet));
    expect(pdf.getPage(0).getWidth()).toBeCloseTo(mmToPt(297));
    expect(pdf.getPage(0).getHeight()).toBeCloseTo(mmToPt(420));
    expect(progress).toEqual(Array.from({ length: 17 }, (_, index) => index + 1));
  });
});
