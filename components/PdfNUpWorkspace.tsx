"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { exportNUpPlan, prepareNUpSource, planNUpSources, type NUpSource, type NUpPlan, type NUpExportProgress } from "@/lib/pdf-n-up";
import { DEFAULT_NUP_OPTIONS, type NUpOptions } from "@/lib/pdf-n-up-layout";
import { nUpFilename } from "@/lib/pdf-n-up-export";
import { formatBytes } from "@/lib/download";
import { kindOf } from "@/lib/tools";
import PdfNUpSettings from "./PdfNUpSettings";
import PdfNUpPreview from "./PdfNUpPreview";
import ResultCenter, { type WorkspaceResult } from "./ResultCenter";

type Props = { files: File[]; language: "en" | "th"; busy?: boolean; onProcessMore?: () => void; onBusyChange?: (busy: boolean) => void };
type Input = { id: number; file: File };
type LoadedInput = Input & { source: NUpSource | null };
type SourceState = { inputs: Input[]; entries: LoadedInput[] };
type ExportState = {
  plan: NUpPlan;
  status: "processing" | "cancelling" | "cancelled" | "failed" | "success";
  progress: NUpExportProgress;
  result?: WorkspaceResult;
};
type ActiveJob = { controller: AbortController };

/** Settings, real-sheet preview and local vector export. */
export default function PdfNUpWorkspace({ files, language, busy = false, onProcessMore, onBusyChange }: Props) {
  const th = language === "th";
  const [options, setOptions] = useState<NUpOptions>({ ...DEFAULT_NUP_OPTIONS });
  const [inputs, setInputs] = useState<Input[]>(() => files.map((file, id) => ({ file, id })));
  const nextId = useRef(files.length);
  const picker = useRef<HTMLInputElement>(null);
  const cache = useRef(new WeakMap<File, Promise<NUpSource>>());
  const [rejected, setRejected] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<SourceState | null>(null);
  const [retry, setRetry] = useState(0);
  const [job, setJob] = useState<ExportState | null>(null);
  const activeJob = useRef<ActiveJob | null>(null);
  const current = loaded?.inputs === inputs ? loaded : null;
  const loading = inputs.length > 0 && !current;
  const failed = current?.entries.some((entry) => !entry.source) ?? false;
  const totalPages = current?.entries.reduce((sum, entry) => sum + (entry.source?.getPageCount() ?? 0), 0) ?? 0;
  const totalSize = inputs.reduce((sum, input) => sum + input.file.size, 0);
  useEffect(() => {
    let active = true;
    async function load() {
      const entries: LoadedInput[] = [];
      for (const input of inputs) {
        if (!active) return;
        let promise = cache.current.get(input.file);
        if (!promise) {
          promise = prepareNUpSource(input.file);
          cache.current.set(input.file, promise);
        }
        try {
          entries.push({ ...input, source: await promise });
        } catch {
          cache.current.delete(input.file);
          entries.push({ ...input, source: null });
        }
      }
      if (active) setLoaded({ inputs, entries });
    }
    void load();
    return () => { active = false; };
  }, [inputs, retry]);

  useEffect(() => () => {
    activeJob.current?.controller.abort();
    activeJob.current = null;
    onBusyChange?.(false);
  }, [onBusyChange]);

  const plan = useMemo(() => {
    if (!current?.entries.length || current.entries.some((entry) => !entry.source)) return null;
    try {
      return planNUpSources(current.entries.map((entry) => ({ source: entry.source!, name: entry.file.name })), options);
    } catch { return null; }
  }, [current, options]);

  const currentJob = job?.plan === plan ? job : null;
  const processing = currentJob?.status === "processing" || currentJob?.status === "cancelling";
  const disabled = busy || processing;
  const fileControlsDisabled = disabled || loading;
  const changeOptions = (next: NUpOptions) => {
    if (activeJob.current) return;
    setJob(null);
    setOptions(next);
  };

  const addFiles = (incoming: File[]) => {
    if (disabled || activeJob.current) return;
    const valid = incoming.filter((file) => kindOf(file) === "pdf");
    setRejected(incoming.filter((file) => kindOf(file) !== "pdf").map((file) => file.name));
    if (!valid.length) return;
    const additions = valid.map((file) => ({ file, id: nextId.current++ }));
    setJob(null);
    setInputs((previous) => [...previous, ...additions]);
  };

  const moveFile = (index: number, offset: number) => {
    if (fileControlsDisabled || activeJob.current) return;
    const target = index + offset;
    if (target < 0 || target >= inputs.length) return;
    setJob(null);
    setInputs((previous) => {
      const next = [...previous];
      const [entry] = next.splice(index, 1);
      next.splice(target, 0, entry);
      return next;
    });
  };
  const removeFile = (id: number) => {
    if (fileControlsDisabled || activeJob.current) return;
    setJob(null);
    setInputs((previous) => previous.filter((entry) => entry.id !== id));
  };

  async function create() {
    if (!plan || busy || activeJob.current) return;
    const controller = new AbortController();
    const token = { controller };
    activeJob.current = token;
    onBusyChange?.(true);
    const initial: ExportState = { plan, status: "processing", progress: { phase: "placing", done: 0, total: plan.selected.length } };
    setJob(initial);
    const isCurrent = () => activeJob.current === token;
    try {
      const blob = await exportNUpPlan(plan, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (isCurrent() && !controller.signal.aborted) setJob({ ...initial, progress });
        },
      });
      if (!isCurrent()) return;
      if (controller.signal.aborted) { setJob({ ...initial, status: "cancelled" }); return; }
      const result: WorkspaceResult = {
        label: th ? `จัด ${plan.selected.length} หน้าเป็น ${plan.sheetCount} แผ่น` : `${plan.selected.length} source pages → ${plan.sheetCount} sheets`,
        entries: [{ name: nUpFilename(inputs.length === 1 ? inputs[0].file.name : "fastfiles-combined.pdf", options.pagesPerSheet), blob, originalSize: totalSize, sourceName: inputs.map((entry) => entry.file.name).join(", ") }],
        before: totalSize,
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
          {plan ? <PdfNUpPreview plan={plan} language={language} paused={disabled} /> : failed ? (
            <div role="alert" className="error-panel">
              {th ? "ไม่สามารถเปิด PDF บางไฟล์ได้ โปรดนำไฟล์ที่มีปัญหาออกหรือลองใหม่" : "Some PDFs could not be opened. Remove the affected files or retry."}
              <button type="button" className="text-button" onClick={() => { setLoaded(null); setRetry((value) => value + 1); }}>{th ? "ลองใหม่" : "Retry"}</button>
            </div>
          ) : !inputs.length ? <p role="status">{th ? "เพิ่มไฟล์ PDF เพื่อเริ่มจัดหน้า" : "Add PDFs to begin arranging pages."}</p> : loading ? <p role="status">{th ? "กำลังอ่าน PDF…" : "Opening PDF…"}</p> : (
            <p role="status">{th ? "ปรับการตั้งค่าให้ถูกต้องเพื่อแสดงตัวอย่าง" : "Correct the settings to see the preview."}</p>
          )}
        </div>
        <aside className="action-card">
          <h2>{th ? "จัดหลายหน้า PDF ต่อแผ่น" : "PDF N-up"}</h2>
          <section className="pdf-n-up-file-list" aria-label={th ? "ไฟล์ต้นฉบับ" : "Source files"} data-testid="pdf-n-up-file-list">
            <div className="pdf-n-up-file-heading">
              <strong>{th ? "ไฟล์ต้นฉบับ" : "Source files"} ({inputs.length})</strong>
              <button type="button" className="secondary-button compact" disabled={fileControlsDisabled} onClick={() => picker.current?.click()}>{th ? "เพิ่ม PDF" : "Add PDFs"} +</button>
              <input ref={picker} type="file" multiple accept="application/pdf,.pdf" hidden data-testid="pdf-n-up-add-input" onChange={(event) => { addFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
            </div>
            <p>{th ? "รวมหน้าตามลำดับไฟล์เป็น PDF เดียว" : "Pages are combined in file order into one PDF."} · {formatBytes(totalSize)}</p>
            {inputs.map((entry, index) => {
              const loadedEntry = current?.entries.find((item) => item.id === entry.id);
              return <div key={entry.id} className="pdf-n-up-file-row" data-testid="pdf-n-up-file-row">
                <div className="pdf-n-up-filename"><strong>{index + 1}. {entry.file.name}</strong><br />
                  <small>{formatBytes(entry.file.size)}{loadedEntry?.source ? ` · ${loadedEntry.source.getPageCount()} ${th ? "หน้า" : "pages"}` : loadedEntry ? (th ? " · เปิดไม่ได้" : " · Cannot open") : ""}</small>
                </div>
                <div className="pdf-n-up-file-actions">
                  <button type="button" className="text-button" disabled={fileControlsDisabled || index === 0} aria-label={th ? `เลื่อนไฟล์ ${index + 1} ขึ้น` : `Move file ${index + 1} up`} onClick={() => moveFile(index, -1)}>↑</button>
                  <button type="button" className="text-button" disabled={fileControlsDisabled || index === inputs.length - 1} aria-label={th ? `เลื่อนไฟล์ ${index + 1} ลง` : `Move file ${index + 1} down`} onClick={() => moveFile(index, 1)}>↓</button>
                  <button type="button" className="text-button" disabled={fileControlsDisabled} aria-label={th ? `ลบไฟล์ ${index + 1}` : `Remove file ${index + 1}`} onClick={() => removeFile(entry.id)}>×</button>
                </div>
              </div>;
            })}
            {!!rejected.length && <p role="alert">{th ? "รองรับเฉพาะ PDF" : "Only PDF files are supported"}: {rejected.join(", ")}</p>}
            {(totalPages > 150 || totalSize > 200 * 1024 * 1024) && <p role="status">{th ? "ไฟล์ขนาดใหญ่อาจใช้หน่วยความจำมาก" : "Large documents may require significant browser memory."}</p>}
          </section>
          <PdfNUpSettings options={options} onChange={changeOptions} pageCount={totalPages} fileCount={inputs.length} language={language} busy={disabled || loading || failed || !inputs.length} />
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
