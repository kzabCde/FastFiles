"use client";

import { useEffect, useMemo, useState } from "react";
import { prepareNUpSource, planNUp, type NUpSource } from "@/lib/pdf-n-up";
import { DEFAULT_NUP_OPTIONS, type NUpOptions } from "@/lib/pdf-n-up-layout";
import PdfNUpSettings from "./PdfNUpSettings";
import PdfNUpPreview from "./PdfNUpPreview";

type Props = { file: File; language: "en" | "th"; busy?: boolean };
type SourceState = { file: File; source: NUpSource | null; failed: boolean };

/** Settings and real-sheet preview. Export controls and route registration follow in M04/M05. */
export default function PdfNUpWorkspace({ file, language, busy = false }: Props) {
  const th = language === "th";
  const [options, setOptions] = useState<NUpOptions>({ ...DEFAULT_NUP_OPTIONS });
  const [loaded, setLoaded] = useState<SourceState | null>(null);
  const [retry, setRetry] = useState(0);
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

  const plan = useMemo(() => {
    if (!source) return null;
    try { return planNUp(source, options); } catch { return null; }
  }, [source, options]);

  return (
    <div className="workspace-grid" data-testid="pdf-n-up-workspace">
      <div style={{ minWidth: 0 }}>
        {plan ? <PdfNUpPreview plan={plan} language={language} /> : current?.failed ? (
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
        <p>{file.name}</p>
        <PdfNUpSettings options={options} onChange={setOptions} pageCount={source?.getPageCount() ?? 0} language={language} busy={busy || !source} />
        <p className="muted">{th ? "ฟอร์ม หมายเหตุ และลายเซ็นดิจิทัลแบบโต้ตอบอาจไม่ถูกเก็บไว้" : "Interactive forms, annotations and digital signatures may not be retained."}</p>
      </aside>
    </div>
  );
}
