import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildFolderName, isSafeFileName } from "./report.ts";
import type { PinpointReport } from "./types.ts";
import type { DecodedFile } from "./wire.ts";

/**
 * Writes one report as `<dir>/<timestamp>-<slug>/{report.json, note.md, images, attachments}`;
 * the Vite plugin and `pinpoint pull` both use it, so a local and a deployed report look the same.
 */
export async function writeReportFolder(
  dir: string,
  report: PinpointReport,
  files: readonly DecodedFile[],
): Promise<string> {
  const base = buildFolderName(report.createdAt ?? new Date().toISOString(), report.note ?? "");
  let path = join(dir, base);
  for (let n = 2; ; n++) {
    try {
      await mkdir(path, { recursive: false });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") await mkdir(dir, { recursive: true });
      else if ((error as NodeJS.ErrnoException).code === "EEXIST") path = join(dir, `${base}-${n}`);
      else throw error;
    }
  }
  await writeFile(join(path, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(join(path, "note.md"), renderNote(report));
  for (const f of files) {
    if (!isSafeFileName(f.name) || f.name === "report.json" || f.name === "note.md") continue;
    await writeFile(join(path, f.name), f.data);
  }
  return path;
}

export function renderNote(report: PinpointReport): string {
  const lines = [`# Pinpoint ${report.createdAt}`, "", report.note || "(no note)", ""];
  const page = report.page;
  if (page) {
    lines.push(`- Page: ${page.url}`);
    lines.push(`- Viewport: ${page.viewport?.width}×${page.viewport?.height} @${page.dpr}x`);
  }
  if (report.screenshot)
    lines.push(`- Screenshot: ${report.screenshot.file} (${report.screenshot.method})`);
  for (const [i, s] of (report.shapes ?? []).entries()) {
    const b = s.bbox;
    const top = s.dom?.[0]?.selector;
    lines.push(
      `- Shape ${i + 1}: ${s.crop ?? "no crop"}, box ${b?.x},${b?.y} ${b?.width}×${b?.height}${top ? `, ${top}` : ""}`,
    );
  }
  const sel = report.selection;
  if (sel) {
    const where = [
      sel.shape === null ? "" : ` (shape ${sel.shape + 1})`,
      sel.heading ? ` under "${sel.heading}"` : "",
    ].join("");
    const text = sel.text.replace(/\s+/g, " ").trim();
    lines.push(`- Selected text${where}: "${text.length > 300 ? `${text.slice(0, 299)}…` : text}"`);
  }
  if (report.attachments?.length) lines.push(`- Attachments: ${report.attachments.join(", ")}`);
  if (report.errors?.length) lines.push(`- Errors: ${report.errors.join("; ")}`);
  return `${lines.join("\n")}\n`;
}
