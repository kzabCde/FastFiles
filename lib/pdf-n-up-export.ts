import { safeFilename } from "./download";
import type { NUpCount } from "./pdf-n-up-layout";

/** Preserve the layout suffix and extension even for very long source names. */
export function nUpFilename(source: string, count: NUpCount): string {
  const suffix = `-${count}up.pdf`;
  const base = safeFilename(source.replace(/\.pdf$/i, ""), "fastfiles").slice(0, 180 - suffix.length).replace(/[. ]+$/, "");
  return (base || "fastfiles") + suffix;
}
