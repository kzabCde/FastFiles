import { expect, test, type Page } from "@playwright/test";
import { PDFDocument, StandardFonts, PDFName, PDFDict, rgb } from "pdf-lib";
import fs from "node:fs/promises";

async function fixture(count: number) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < count; i++) {
    const page = pdf.addPage([595.28, 841.89]);
    page.drawText("Source page " + (i + 1), { x: 50, y: 750, font, size: 30 });
    page.drawRectangle({ x: 50, y: 400, width: 300, height: 150, color: rgb(0.15, 0.3, 0.6) });
  }
  return { name: "document.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) };
}

async function openPdf(page: Page, count: number) {
  await page.goto("/tools/pdf-n-up");
  await page.locator('input[type="file"]').setInputFiles(await fixture(count));
  await expect(page.getByTestId("pdf-n-up-settings")).toBeVisible();
  await expect(page.getByTestId("pdf-n-up-create")).toBeEnabled();
}

async function downloadPdf(page: Page, name: string) {
  await page.getByTestId("pdf-n-up-create").click();
  const result = page.getByTestId("result-center");
  await expect(result).toBeVisible({ timeout: 30_000 });
  const pending = page.waitForEvent("download");
  await result.getByRole("button", { name: "Download", exact: true }).first().click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe(name);
  return PDFDocument.load(await fs.readFile((await download.path())!));
}

test("PDF N-up discovers the tool from search and opens the standalone route", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "What do you want to do?" }).fill("pages per sheet");
  await page.locator("#tools").getByRole("button", { name: /PDF N-up/i }).click();
  await expect(page).toHaveURL(/\/tools\/pdf-n-up$/);
  await expect(page.getByTestId("standalone-tool-dropzone")).toBeVisible();
});

test("PDF N-up renders real source content and downloads 48 pages as 24 A4 landscape sheets", async ({ page }) => {
  await openPdf(page, 48);
  await expect(page.getByTestId("pdf-n-up-summary")).toHaveText("48 source pages → 24 PDF pages");
  const canvas = page.getByTestId("pdf-n-up-preview-canvas").locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  expect(await canvas.evaluate((element: HTMLCanvasElement) => {
    const ctx = element.getContext("2d")!;
    const pixels = ctx.getImageData(0, 0, element.width, element.height).data;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 100 && pixels[i + 1] < 160 && pixels[i + 2] > 100 && pixels[i + 2] > pixels[i]) return true;
    }
    return false;
  })).toBe(true);
  await page.getByRole("button", { name: "Next sheet" }).click();
  await expect(page.getByTestId("pdf-n-up-source-pages")).toHaveText("Source pages: 3, 4");
  const pdf = await downloadPdf(page, "document-2up.pdf");
  expect(pdf.getPageCount()).toBe(24);
  expect(pdf.getPage(0).getWidth()).toBeCloseTo(841.89, 1);
  expect(pdf.getPage(0).getHeight()).toBeCloseTo(595.28, 1);
  expect(pdf.getPage(0).node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict)?.keys()).toHaveLength(2);
});

test("PDF N-up validates range, updates order and exports an odd final sheet", async ({ page }) => {
  await openPdf(page, 9);
  await page.getByLabel("Pages per sheet").selectOption("4");
  await page.getByLabel("Orientation").selectOption("portrait");
  await page.getByLabel("Page order").selectOption("reverse");
  const range = page.getByLabel("Page range (blank for all)");
  await range.fill("1-99");
  await expect(page.getByTestId("pdf-n-up-create")).toBeDisabled();
  await range.fill("2-6");
  await expect(page.getByTestId("pdf-n-up-summary")).toHaveText("5 source pages → 2 PDF pages");
  await expect(page.getByTestId("pdf-n-up-source-pages")).toHaveText("Source pages: 6, 5, 4, 3");
  await page.getByRole("button", { name: "Next sheet" }).click();
  await expect(page.getByTestId("pdf-n-up-source-pages")).toHaveText("Source pages: 2");
  await expect(page.getByTestId("pdf-n-up-preview-canvas").locator("canvas")).toBeVisible();
  const pdf = await downloadPdf(page, "document-4up.pdf");
  expect(pdf.getPageCount()).toBe(2);
  expect(pdf.getPage(0).getWidth()).toBeLessThan(pdf.getPage(0).getHeight());
  expect(pdf.getPage(1).node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict)?.keys()).toHaveLength(1);
  await page.getByLabel("Pages per sheet").selectOption("6");
  await expect(page.getByTestId("result-center")).toHaveCount(0);
});

test("PDF N-up works after universal upload, switches Thai and fits mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles(await fixture(3));
  await page.locator(".suggested-tools").getByRole("button", { name: /PDF N-up/i }).click();
  await expect(page.getByTestId("pdf-n-up-preview-canvas").locator("canvas")).toBeVisible();
  await page.getByRole("button", { name: "Switch to Thai" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("จัดหลายหน้า PDF ต่อแผ่น");
  await expect(page.getByTestId("pdf-n-up-summary")).toHaveText("3 หน้าต้นฉบับ → 2 หน้า PDF");
  const metrics = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: document.documentElement.clientWidth }));
  expect(metrics.scroll).toBeLessThanOrEqual(metrics.width + 1);
});

test("PDF N-up rejects a corrupted input before starting the workspace", async ({ page }) => {
  await page.goto("/tools/pdf-n-up");
  await page.locator('input[type="file"]').setInputFiles({ name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a PDF") });
  await expect(page.getByText(/corrupted or invalid/i)).toBeVisible();
  await expect(page.getByTestId("pdf-n-up-workspace")).toHaveCount(0);
});


test("PDF N-up adds files inside the workspace, reorders and exports across file boundaries", async ({ page }) => {
  await openPdf(page, 3);
  const second = { ...(await fixture(2)), name: "second.pdf" };
  await page.getByTestId("pdf-n-up-add-input").setInputFiles(second);
  const rows = page.getByTestId("pdf-n-up-file-row");
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId("pdf-n-up-summary")).toHaveText("5 source pages → 3 PDF pages");
  await page.getByRole("button", { name: "Next sheet" }).click();
  await expect(page.getByTestId("pdf-n-up-file-pages")).toHaveText("document.pdf · p. 3 | second.pdf · p. 1");
  await page.getByRole("button", { name: "Move file 2 up" }).click();
  await expect(rows.first()).toContainText("second.pdf");
  await expect(page.getByTestId("pdf-n-up-create")).toBeEnabled();
  await page.getByRole("spinbutton", { name: "Sheet number" }).fill("1");
  await expect(page.getByTestId("pdf-n-up-file-pages")).toHaveText("second.pdf · p. 1 | second.pdf · p. 2");
  const result = await downloadPdf(page, "fastfiles-combined-2up.pdf");
  expect(result.getPageCount()).toBe(3);
  await page.getByRole("button", { name: "Remove file 1" }).click();
  await expect(page.getByTestId("result-center")).toHaveCount(0);
  await expect(page.getByTestId("pdf-n-up-summary")).toHaveText("3 source pages → 2 PDF pages");
});

test("PDF N-up accepts multiple initial files on both entry paths", async ({ page }) => {
  const a = await fixture(2), b = { ...(await fixture(1)), name: "second.pdf" };
  await page.goto("/tools/pdf-n-up");
  await page.locator('input[type="file"]').setInputFiles([a, b]);
  await expect(page.getByTestId("pdf-n-up-summary")).toHaveText("3 source pages → 2 PDF pages");
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles([a, b]);
  await page.locator(".suggested-tools").getByRole("button", { name: /PDF N-up/i }).click();
  await expect(page.getByTestId("pdf-n-up-summary")).toHaveText("3 source pages → 2 PDF pages");
});
