"use client";

import {
  DEFAULT_NUP_OPTIONS, NUP_COUNTS, NUP_PAPER_MM, getNUpLayout, selectNUpPages,
  type NUpCount, type NUpOptions, type NUpOrder, type NUpOrientation, type NUpPaper,
} from "@/lib/pdf-n-up-layout";

type Props = {
  fileCount?: number;
  options: NUpOptions;
  onChange: (options: NUpOptions) => void;
  pageCount: number;
  language: "en" | "th";
  busy?: boolean;
};

/** Shared controlled settings panel. */
export default function PdfNUpSettings({ options, onChange, pageCount, language, busy = false, fileCount = 1 }: Props) {
  const th = language === "th";
  const patch = (value: Partial<NUpOptions>) => onChange({ ...options, ...value });
  let selectedCount = 0;
  let invalid = false;
  try {
    getNUpLayout(options);
    if (pageCount > 0) selectedCount = selectNUpPages(pageCount, options.pageRange, options.order).length;
  } catch {
    invalid = true;
  }
  const numeric = (value: number) => Number.isFinite(value) ? value : "";

  return (
    <fieldset disabled={busy} data-testid="pdf-n-up-settings" className="pdf-n-up-settings">
      <legend className="section-kicker">{th ? "การจัดหน้า PDF" : "PDF N-UP OPTIONS"}</legend>
      <div className="control-group">
        <label>
          {th ? "จำนวนหน้าต่อแผ่น" : "Pages per sheet"}
          <select value={options.pagesPerSheet} onChange={(event) => patch({ pagesPerSheet: Number(event.target.value) as NUpCount })}>
            {NUP_COUNTS.map((count) => <option key={count} value={count}>{count}</option>)}
          </select>
        </label>
      </div>
      <div className="field-pair">
        <label>
          {th ? "ขนาดกระดาษ" : "Paper size"}
          <select value={options.paper} onChange={(event) => patch({ paper: event.target.value as NUpPaper })}>
            {Object.entries(NUP_PAPER_MM).map(([paper, [width, height]]) => <option key={paper} value={paper}>{paper.toUpperCase()} ({width} × {height} mm)</option>)}
            <option value="custom">{th ? "กำหนดเอง" : "Custom"}</option>
          </select>
        </label>
        <label>
          {th ? "แนวกระดาษ" : "Orientation"}
          <select value={options.orientation} onChange={(event) => patch({ orientation: event.target.value as NUpOrientation })}>
            <option value="landscape">{th ? "แนวนอน" : "Landscape"}</option>
            <option value="portrait">{th ? "แนวตั้ง" : "Portrait"}</option>
            <option value="auto">{th ? "อัตโนมัติ" : "Auto"}</option>
          </select>
        </label>
      </div>
      {options.paper === "custom" && <div className="field-pair">
        <label>{th ? "กว้าง (มม.)" : "Width (mm)"}<input type="number" min={25} max={1000} step="any" value={numeric(options.customWidthMm)} onChange={(event) => patch({ customWidthMm: event.target.valueAsNumber })} /></label>
        <label>{th ? "สูง (มม.)" : "Height (mm)"}<input type="number" min={25} max={1000} step="any" value={numeric(options.customHeightMm)} onChange={(event) => patch({ customHeightMm: event.target.valueAsNumber })} /></label>
      </div>}
      <div className="field-pair">
        <label>{th ? "ระยะขอบ (มม.)" : "Margin (mm)"}<input type="number" min={0} max={100} step="any" value={numeric(options.marginMm)} onChange={(event) => patch({ marginMm: event.target.valueAsNumber })} /></label>
        <label>{th ? "ช่องว่าง (มม.)" : "Spacing (mm)"}<input type="number" min={0} max={100} step="any" value={numeric(options.gapMm)} onChange={(event) => patch({ gapMm: event.target.valueAsNumber })} /></label>
      </div>
      <div className="control-group">
        <label>
          {th ? "ลำดับการจัดหน้า" : "Page order"}
          <select value={options.order} onChange={(event) => patch({ order: event.target.value as NUpOrder })}>
            <option value="horizontal">{th ? "แนวนอน (ซ้ายไปขวา)" : "Horizontal (row by row)"}</option>
            <option value="vertical">{th ? "แนวตั้ง (บนลงล่าง)" : "Vertical (column by column)"}</option>
            <option value="reverse">{th ? "ย้อนลำดับหน้าทั้งหมด" : "Reverse source pages"}</option>
          </select>
        </label>
        <label className="pdf-n-up-border-toggle"><input type="checkbox" checked={options.border} onChange={(event) => patch({ border: event.target.checked })} /> {th ? "เส้นขอบแต่ละหน้า" : "Page borders"}</label>
      </div>
      <div className="control-group">
        <label>
          {th ? "ช่วงหน้า (เว้นว่างเพื่อใช้ทุกหน้า)" : "Page range (blank for all)"}
          <input type="text" value={options.pageRange} placeholder="1-3, 6, 9-12" onChange={(event) => patch({ pageRange: event.target.value })} />
        </label>
      </div>
      {fileCount > 1 && <p className="muted">{th ? "ช่วงหน้าและการย้อนลำดับใช้เลขหน้ารวมตามลำดับไฟล์ทั้งหมด" : "Page ranges and reverse order use global page numbers across all files."}</p>}
      {invalid ? <p role="alert">{th ? "ตรวจสอบขนาดกระดาษ ระยะขอบ ช่องว่าง และช่วงหน้าที่เลือก" : "Check paper dimensions, margins, spacing and page range."}</p> : <p aria-live="polite" data-testid="pdf-n-up-summary">
        {th ? `${selectedCount} หน้าต้นฉบับ → ${Math.ceil(selectedCount / options.pagesPerSheet)} หน้า PDF` : `${selectedCount} source pages → ${Math.ceil(selectedCount / options.pagesPerSheet)} PDF pages`}
      </p>}
      <button type="button" className="text-button" onClick={() => onChange({ ...DEFAULT_NUP_OPTIONS })}>{th ? "คืนค่าเริ่มต้น" : "Reset layout"}</button>
    </fieldset>
  );
}
