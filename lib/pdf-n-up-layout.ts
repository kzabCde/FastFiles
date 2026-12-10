export const NUP_COUNTS = [2, 4, 6, 8, 9, 16] as const;
export type NUpCount = typeof NUP_COUNTS[number];
export const NUP_PAPER_MM = {
  a3: [297, 420], a4: [210, 297], a5: [148, 210],
  letter: [215.9, 279.4], legal: [215.9, 355.6],
} as const;
export type NUpPaper = keyof typeof NUP_PAPER_MM | "custom";
export type NUpOrientation = "portrait" | "landscape" | "auto";
export type NUpOrder = "horizontal" | "vertical" | "reverse";
export type NUpOptions = {
  pagesPerSheet: NUpCount;
  paper: NUpPaper;
  orientation: NUpOrientation;
  customWidthMm: number;
  customHeightMm: number;
  marginMm: number;
  gapMm: number;
  order: NUpOrder;
  border: boolean;
  pageRange: string;
};
export const DEFAULT_NUP_OPTIONS: Readonly<NUpOptions> = {
  pagesPerSheet: 2, paper: "a4", orientation: "landscape",
  customWidthMm: 210, customHeightMm: 297, marginMm: 5, gapMm: 5,
  order: "horizontal", border: false, pageRange: "",
};
export type NUpPageSize = { width: number; height: number };
export type NUpCell = NUpPageSize & { x: number; y: number };
export type NUpLayout = NUpPageSize & {
  orientation: Exclude<NUpOrientation, "auto">;
  columns: number; rows: number; margin: number; gap: number;
  cellWidth: number; cellHeight: number;
};
export const mmToPt = (mm: number) => mm * 72 / 25.4;

export function resolveNUpOptions(options: Partial<NUpOptions> = {}): NUpOptions {
  const value = { ...DEFAULT_NUP_OPTIONS, ...options };
  if (!NUP_COUNTS.includes(value.pagesPerSheet)) throw new Error("Unsupported pages per sheet.");
  if (value.paper !== "custom" && !Object.hasOwn(NUP_PAPER_MM, value.paper)) throw new Error("Unsupported paper size.");
  if (!["portrait", "landscape", "auto"].includes(value.orientation)) throw new Error("Unsupported orientation.");
  if (!["horizontal", "vertical", "reverse"].includes(value.order)) throw new Error("Unsupported page order.");
  if (typeof value.border !== "boolean" || typeof value.pageRange !== "string") throw new Error("Invalid layout options.");
  for (const distance of [value.marginMm, value.gapMm]) {
    if (!Number.isFinite(distance) || distance < 0 || distance > 100) throw new Error("Margin and spacing must be between 0 and 100 mm.");
  }
  if (value.paper === "custom" && [value.customWidthMm, value.customHeightMm].some((size) => !Number.isFinite(size) || size < 25 || size > 1000)) {
    throw new Error("Custom paper dimensions must be between 25 and 1000 mm.");
  }
  return value;
}

/** Empty range means all pages. Explicit ranges are strict, unique and ascending. */
export function selectNUpPages(pageCount: number, range = "", order: NUpOrder = "horizontal"): number[] {
  if (!Number.isSafeInteger(pageCount) || pageCount <= 0) throw new Error("The PDF has no pages.");
  const selected = new Set<number>();
  if (!range.trim()) {
    for (let i = 0; i < pageCount; i++) selected.add(i);
  } else {
    for (const part of range.split(",")) {
      const match = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(part.trim());
      if (!match) throw new Error("Enter a valid page range such as 1-3, 6, 9-12.");
      const first = Number(match[1]);
      const last = Number(match[2] ?? match[1]);
      if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last < 1 || first > pageCount || last > pageCount) {
        throw new Error("Page range is outside the PDF.");
      }
      for (let i = Math.min(first, last); i <= Math.max(first, last); i++) selected.add(i - 1);
    }
  }
  const pages = [...selected].sort((a, b) => a - b);
  return order === "reverse" ? pages.reverse() : pages;
}

function grid(count: NUpCount, landscape: boolean): [number, number] {
  const dimensions: Record<NUpCount, [number, number]> = {
    2: [2, 1], 4: [2, 2], 6: [3, 2], 8: [4, 2], 9: [3, 3], 16: [4, 4],
  };
  const [columns, rows] = dimensions[count];
  return landscape ? [columns, rows] : [rows, columns];
}

function makeLayout(options: NUpOptions, orientation: "portrait" | "landscape"): NUpLayout | null {
  const dimensions = options.paper === "custom"
    ? [options.customWidthMm, options.customHeightMm]
    : NUP_PAPER_MM[options.paper];
  const landscape = orientation === "landscape";
  const short = mmToPt(Math.min(...dimensions));
  const long = mmToPt(Math.max(...dimensions));
  const [width, height] = landscape ? [long, short] : [short, long];
  const [columns, rows] = grid(options.pagesPerSheet, landscape);
  const margin = mmToPt(options.marginMm);
  const gap = mmToPt(options.gapMm);
  const cellWidth = (width - 2 * margin - (columns - 1) * gap) / columns;
  const cellHeight = (height - 2 * margin - (rows - 1) * gap) / rows;
  if (cellWidth <= 0 || cellHeight <= 0) return null;
  return { width, height, orientation, columns, rows, margin, gap, cellWidth, cellHeight };
}

/** Auto orientation maximizes fitted area across all selected visible page sizes. */
export function getNUpLayout(input: Partial<NUpOptions> = {}, pages: readonly NUpPageSize[] = []): NUpLayout {
  const options = resolveNUpOptions(input);
  if (options.orientation !== "auto") {
    const result = makeLayout(options, options.orientation);
    if (!result) throw new Error("Margin and spacing leave no room for pages.");
    return result;
  }
  const portrait = makeLayout(options, "portrait");
  const landscape = makeLayout(options, "landscape");
  if (!portrait && !landscape) throw new Error("Margin and spacing leave no room for pages.");
  if (!portrait) return landscape!;
  if (!landscape) return portrait;
  const sizes = pages.length ? pages : [{ width: 210, height: 297 }];
  const score = (layout: NUpLayout) => sizes.reduce((sum, page) => {
    const scale = Math.min(layout.cellWidth / page.width, layout.cellHeight / page.height);
    return sum + page.width * page.height * scale * scale;
  }, 0);
  return score(landscape) >= score(portrait) ? landscape : portrait;
}

/** PDF coordinate space: origin at the bottom left, first slot at the top left. */
export function getNUpCell(layout: NUpLayout, slot: number, order: NUpOrder = "horizontal"): NUpCell {
  if (!Number.isInteger(slot) || slot < 0 || slot >= layout.columns * layout.rows) throw new Error("Invalid page slot.");
  const column = order === "vertical" ? Math.floor(slot / layout.rows) : slot % layout.columns;
  const row = order === "vertical" ? slot % layout.rows : Math.floor(slot / layout.columns);
  return {
    x: layout.margin + column * (layout.cellWidth + layout.gap),
    y: layout.height - layout.margin - (row + 1) * layout.cellHeight - row * layout.gap,
    width: layout.cellWidth, height: layout.cellHeight,
  };
}

export function fitNUpPage(cell: NUpCell, page: NUpPageSize): NUpCell & { scale: number } {
  if (!(page.width > 0 && page.height > 0 && Number.isFinite(page.width) && Number.isFinite(page.height))) throw new Error("Invalid PDF page bounds.");
  const scale = Math.min(cell.width / page.width, cell.height / page.height);
  const width = page.width * scale;
  const height = page.height * scale;
  return { x: cell.x + (cell.width - width) / 2, y: cell.y + (cell.height - height) / 2, width, height, scale };
}
