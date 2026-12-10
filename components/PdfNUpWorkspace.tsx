"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { exportNUpPlan, prepareNUpSource, planNUp, type NUpSource, type NUpPlan, type NUpExportProgress } from "@/lib/pdf-n-up";
import { DEFAULT_NUP_OPTIONS, type NUpOptions } from "@/lib/pdf-n-up-layout";
import { nUpFilename } from "@/lib/pdf-n-up-export";
import { formatBytes } from "@/lib/download";
import PdfNUpSettings from "./PdfNUpSettings";
import PdfNUpPreview from "./PdfNUpPreview";
import ResultCenter, { type WorkspaceResult } from "./ResultCenter";

type Props = { file: File; language: "en" | "th"; busy?: boolean; onProcessMore?: () => void; onBusyChange?: (busy: boolean) => void };
type SourceState = { file: File; source: NUpSource | null; failed: boolean };
type ExportState = {
  file: File;
  plan: NUpPlan;
  status: "processing" | "cancelling" | "cancelled" | "failed" | "success";
  progress: NUpExportProgress;
  result?: WorkspaceResult;
};
type ActiveJob = { file: File; controller: AbortController };

/** Settings, real-sheet preview and local vector export. */
export default function PdfNUpWorkspace({ file, language, busy = false, onProcessMore, onBusyChange }: Props) {
  const th = language === "th";
  const [options, setOptions] = useState<NUpOptions>({ ...DEFAULT_NUP_OPTIONS });
  const [loaded, setLoaded] = useState<SourceState | null>(null);
  const [retry, setRetry] = useState(0);
  const [job, setJob] = useState<ExportState | null>(null);
  const activeJob = useRef<ActiveJob | null>(null);
  const current = loaded?.file === file ? loaded : null;
  const source = current?.source ?? null;
  useEffect(() => {
    let active = true;
    prepareNUpSource(file).then((pdf) => {
      if (active) setLoaded({ file, source: pdf, failed: false });
    }).catch(() => {
      if (active) setLoaded({ file, source: null, failed: true });
    });
    return () => { active = false; };
  }, [file, retry]);

  useEffect(() => () => {
    if (activeJob.current?.file === file) {
      activeJob.current.controller.abort();
      activeJob.current = null;
    }
    onBusyChange?.(false);
  }, [file, onBusyChange]);

  const plan = useMemo(() => {
    if (!source) return null;
    try { return planNUp(source, options); } catch { return null; }
  }, [source, options]);

  const currentJob = job?.file === file && job.plan === plan ? job : null;
  const processing = currentJob?.status === "processing" || currentJob?.status === "cancelling";
  const disabled = busy || processing;
  const changeOptions = (next: NUpOptions) => {
    if (activeJob.current) return;
    setJob(null);
    setOptions(next);
  };

  async function create() {
    if (!plan || busy || activeJob.current) return;
    const controller = new AbortController();
    const token = { file, controller };
    activeJob.current = token;
    onBusyChange?.(true);
    const initial: ExportState = { file, plan, status: "processing", progress: { phase: "placing", done: 0, total: plan.selected.length } };
    setJob(initial);
    const isCurrent = () => activeJob.current === token;
    try {
      const blob = await exportNUpPlan(plan, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (isCurrent() && !controller.signal.aborted) setJob({ ...initial, progress });
        },
      });
      if (!isCurrent() || controller.signal.aborted) return;
      const result: WorkspaceResult = {
        label: th ? `จัด ${plan.selected.length} หน้าเป็น ${plan.sheetCount} แผ่น` : `${plan.selected.length} source pages → ${plan.sheetCount} sheets`,
        entries: [{ name: nUpFilename(file.name, options.pagesPerSheet), blob, originalSize: file.size, sourceName: file.name }],
        before: file.size,
        after: blob.size,
        notice: th ? "ลดจำนวนหน้ากระดาษ ไม่จำเป็นต้องลดขนาดไฟล์ PDF" : "Fewer sheets do not necessarily mean a smaller PDF file.",
      };
      setJob({ ...initial, status: "success", progress: { phase: "complete", done: plan.selected.length, total: plan.selected.length }, result });
    } catch {
      if (isCurrent()) setJob({ ...initial, status: controller.signal.aborted ? "cancelled" : "failed" });
    } finally {
      if (isCurrent()) {
        activeJob.current = null;
        onBusyChange?.(false);
      }
    }
  }

  const cancel = () => {
    if (!activeJob.current || !currentJob || !processing) return;
    activeJob.current.controller.abort();
    setJob({ ...currentJob, status: "cancelling" });
  };
  const progress = currentJob?.progress;
  const percent = progress ? Math.min(100, progress.phase === "complete" ? 100 : Math.floor(progress.done / progress.total * 95)) : 0;

  return (
    <div className="pdf-n-up-workspace" data-testid="pdf-n-up-workspace" data-export-status={currentJob?.status ?? "ready"}>
      <div className="workspace-grid">
        <div style={{ minWidth: 0 }}>
          {plan ? <PdfNUpPreview plan={plan} language={language} paused={disabled} /> : current?.failed ? (
            <div role="alert" className="error-panel">
              {th ? "ไม่สามารถเปิด PDF ได้ โปรดตรวจสอบไฟล์หรือรหัสผ่าน" : "Unable to open PDF. Check the file or password protection."}
              <button type="button" className="text-button" onClick={() => { setLoaded(null); setRetry((value) => value + 1); }}>{th ? "ลองใหม่" : "Retry"}</button>
            </div>
          ) : !source ? <p role="status">{th ? "กำลังอ่าน PDF…" : "Opening PDF…"}</p> : (
            <p role="status">{th ? "ปรับการตั้งค่าให้ถูกต้องเพื่อแสดงตัวอย่าง" : "Correct the settings to see the preview."}</p>
          )}
        </div>
        <aside className="action-card">
          <h2>{th ? "จัดหลายหน้า PDF ต่อแผ่น" : "PDF N-up"}</h2>
          <p className="pdf-n-up-filename">{file.name} · {formatBytes(file.size)}</p>
          <PdfNUpSettings options={options} onChange={changeOptions} pageCount={source?.getPageCount() ?? 0} language={language} busy={disabled || !source} />
          <p className="muted">{th ? "ฟอร์ม หมายเหตุ และลายเซ็นดิจิทัลแบบโต้ตอบอาจไม่ถูกเก็บไว้" : "Interactive forms, annotations and digital signatures may not be retained."}</p>
          <button type="button" className="primary-button" disabled={disabled || !plan} onClick={() => void create()} data-testid="pdf-n-up-create">
            {th ? "สร้าง PDF" : "Create PDF"}{plan ? ` (${plan.sheetCount})` : ""}
          </button>
          {processing && progress && <div className="progress-panel" role="status">
            <span>{currentJob.status === "cancelling" ? (th ? "กำลังยกเลิก…" : "Cancelling…") : progress.phase === "saving" ? (th ? "กำลังบันทึก PDF…" : "Saving PDF…") : (th ? "กำลังจัดหน้า PDF…" : "Arranging PDF pages…")}</span>
            <progress aria-label={th ? "ความคืบหน้าการสร้าง PDF" : "PDF creation progress"} value={percent} max={100} style={{ width: "100%" }} />
            <span>{progress.done} / {progress.total} · {percent}%</span>
            <button type="button" className="secondary-button" disabled={currentJob.status === "cancelling"} onClick={cancel}>{th ? "ยกเลิก" : "Cancel"}</button>
          </div>}
          {currentJob?.status === "cancelled" && <p role="status">{th ? "ยกเลิกแล้ว ไม่มีไฟล์ผลลัพธ์" : "Cancelled. No output file was created."}</p>}
          {currentJob?.status === "failed" && <p role="alert">{th ? "สร้าง PDF ไม่สำเร็จ ลองอีกครั้งหรือเลือกช่วงหน้าให้สั้นลง" : "PDF creation failed. Try again or select a smaller page range."}</p>}
          <p className="muted">{th ? "ประมวลผลบนอุปกรณ์ของคุณ ไม่อัปโหลดไฟล์" : "Processed on your device. No file upload."}</p>
        </aside>
      </div>
      {currentJob?.status === "success" && currentJob.result && <ResultCenter result={currentJob.result} language={language} onChangeSettings={() => setJob(null)} onProcessMore={onProcessMore} />}
    </div>
  );
}
