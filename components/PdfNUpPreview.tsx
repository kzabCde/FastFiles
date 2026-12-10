"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import { createNUpPreviewPdf, getNUpSheetIndices, type NUpPlan } from "@/lib/pdf-n-up";
import { getPdfJs } from "@/lib/pdf-tools";

type Props = { plan: NUpPlan; language: "en" | "th"; paused?: boolean };
type Frame = { plan: NUpPlan; sheet: number; canvas: HTMLCanvasElement };
const MAX_EDGE = 1800;
const MAX_PIXELS = 2_000_000;

export default function PdfNUpPreview({ plan, language, paused = false }: Props) {
  const th = language === "th";
  const [requestedSheet, setRequestedSheet] = useState(0);
  const sheet = Math.min(requestedSheet, plan.sheetCount - 1);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [failure, setFailure] = useState<{ plan: NUpPlan; sheet: number } | null>(null);
  const [retry, setRetry] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const currentFrame = frame?.plan === plan && frame.sheet === sheet ? frame : null;
  const failed = failure?.plan === plan && failure.sheet === sheet;
  const ready = !!currentFrame && !failed;

  useEffect(() => {
    if (paused) return;
    let active = true;
    const controller = new AbortController();
    let loadingTask: PDFDocumentLoadingTask | undefined;
    let renderTask: RenderTask | undefined;
    let canvas: HTMLCanvasElement | undefined;
    let published = false;

    const dispose = () => {
      renderTask?.cancel();
      renderTask = undefined;
      const task = loadingTask;
      loadingTask = undefined;
      if (task) void task.destroy().catch(() => undefined);
    };

    async function render() {
      try {
        const bytes = await createNUpPreviewPdf(plan, sheet, controller.signal);
        if (!active) return;
        const pdfjs = await getPdfJs();
        if (!active) return;
        loadingTask = pdfjs.getDocument({ data: bytes, isEvalSupported: false });
        const doc = await loadingTask.promise;
        if (!active) return;
        const page = await doc.getPage(1);
        if (!active) return;
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(MAX_EDGE / Math.max(base.width, base.height), Math.sqrt(MAX_PIXELS / (base.width * base.height)));
        const viewport = page.getViewport({ scale });
        canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        canvas.style.width = "100%";
        canvas.style.height = "auto";
        canvas.style.display = "block";
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("Canvas is unavailable.");
        renderTask = page.render({ canvasContext: context, viewport, annotationMode: pdfjs.AnnotationMode.DISABLE });
        await renderTask.promise;
        renderTask = undefined;
        if (!active) return;
        page.cleanup();
        published = true;
        setFrame({ plan, sheet, canvas });
        setFailure(null);
      } catch {
        if (active) setFailure({ plan, sheet });
      } finally {
        dispose();
        if (!published && canvas) { canvas.width = 0; canvas.height = 0; }
      }
    }

    const timer = window.setTimeout(() => void render(), 150);
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
      dispose();
    };
  }, [plan, sheet, retry, paused]);

  // Publish only the latest completed frame; stale renders never touch the visible stage.
  useEffect(() => {
    const stage = host.current;
    if (!stage || !currentFrame) return;
    stage.replaceChildren(currentFrame.canvas);
    return () => { stage.replaceChildren(); };
  }, [currentFrame]);

  const changeSheet = (next: number) => {
    if (Number.isFinite(next)) setRequestedSheet(Math.max(0, Math.min(plan.sheetCount - 1, Math.trunc(next))));
  };
  const indices = getNUpSheetIndices(plan, sheet);
  const pages = indices.map((index) => index + 1);
  const references = indices.map((index) => plan.pages[index]);

  return (
    <section className="pdf-viewer" data-testid="pdf-n-up-preview" aria-label={th ? "ตัวอย่าง PDF ที่จัดหน้าแล้ว" : "N-up PDF preview"}>
      <div className="pdf-viewer-toolbar">
        <button type="button" disabled={paused || sheet === 0} onClick={() => changeSheet(sheet - 1)} aria-label={th ? "แผ่นก่อนหน้า" : "Previous sheet"}>←</button>
        <label>{th ? "แผ่น" : "Sheet"} <input type="number" min={1} max={plan.sheetCount} value={sheet + 1} disabled={paused} aria-label={th ? "หมายเลขแผ่น" : "Sheet number"} onChange={(event) => changeSheet(event.target.valueAsNumber - 1)} /> / {plan.sheetCount}</label>
        <button type="button" disabled={paused || sheet + 1 >= plan.sheetCount} onClick={() => changeSheet(sheet + 1)} aria-label={th ? "แผ่นถัดไป" : "Next sheet"}>→</button>
      </div>
      <p className="sheet-footer-note" data-testid="pdf-n-up-source-pages">{th ? "หน้าต้นฉบับ" : "Source pages"}: {pages.join(", ")}</p>
      {plan.sources.length > 1 && <p className="sheet-footer-note" data-testid="pdf-n-up-file-pages">{references.map((ref) => `${ref.name ?? `#${ref.fileIndex + 1}`} · ${th ? "หน้า" : "p."} ${ref.pageIndex + 1}`).join(" | ")}</p>}
      <div className="pdf-viewer-stage" aria-busy={!ready && !failed}>
        {failed ? <div role="alert" className="live-preview-error">
          {th ? "ไม่สามารถแสดงตัวอย่างได้" : "Unable to render the preview."}
          <button type="button" className="text-button" disabled={paused} onClick={() => { setFailure(null); setFrame(null); setRetry((value) => value + 1); }}>{th ? "ลองใหม่" : "Retry"}</button>
        </div> : !ready ? <p role="status">{th ? "กำลังสร้างตัวอย่าง…" : "Rendering preview…"}</p> : null}
        <div ref={host} hidden={!ready} role="img" aria-label={th ? `ตัวอย่างแผ่น ${sheet + 1}` : `Preview of sheet ${sheet + 1}`} data-testid="pdf-n-up-preview-canvas" style={{ width: "100%", maxWidth: plan.layout.orientation === "portrait" ? 620 : 1000, margin: "0 auto" }} />
      </div>
      <p className="sheet-footer-note">{th ? "ตัวอย่างใช้การจัดหน้าเดียวกับไฟล์ PDF ที่ส่งออก" : "Preview uses the same layout as the exported PDF."}</p>
    </section>
  );
}
