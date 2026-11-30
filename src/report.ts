import { measureBbox, roundPoint } from "./geometry.ts";
import {
  type CaptureMethod,
  type DomElementInfo,
  type PinpointReport,
  type Point,
  REPORT_VERSION,
  type ReportSelection,
} from "./types.ts";

export interface ReportInput {
  id: string;
  createdAt: Date;
  note: string;
  page: PinpointReport["page"];
  screenshot: { file: string; width: number; height: number; method: CaptureMethod } | null;
  shapes: Array<{
    polygon: readonly Point[];
    crop: string | null;
    dom: DomElementInfo[];
    region: unknown;
  }>;
  selection?: ReportSelection | null;
  context: unknown;
  attachments: string[];
  errors?: string[];
}

export function buildReport(input: ReportInput): PinpointReport {
  return {
    version: REPORT_VERSION,
    id: input.id,
    createdAt: input.createdAt.toISOString(),
    note: input.note.trim(),
    page: input.page,
    screenshot: input.screenshot,
    shapes: input.shapes.map((s) => {
      const polygon = s.polygon.map(roundPoint);
      const box = measureBbox(polygon);
      return {
        polygon,
        bbox: {
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: Math.round(box.width),
          height: Math.round(box.height),
        },
        crop: s.crop,
        dom: s.dom,
        region: toJson(s.region),
      };
    }),
    ...(input.selection ? { selection: input.selection } : {}),
    context: toJson(input.context),
    attachments: input.attachments,
    errors: input.errors ?? [],
  };
}

/** Host data must survive JSON; anything that does not (cycles, BigInt) is replaced by its error. */
function toJson(value: unknown): unknown {
  if (value === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (error) {
    return { error: `not JSON-serialisable: ${String(error)}` };
  }
}

/** Strips a query parameter (the access key) from a URL before it goes into a report. */
export function stripParam(url: string, param: string): string {
  try {
    const u = new URL(url);
    u.searchParams.delete(param);
    return u.toString();
  } catch {
    return url;
  }
}

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export function isSafeFileName(name: string): boolean {
  return SAFE_NAME.test(name) && !name.includes("..");
}

/** `20261127-143005-the-door-is-blocked`: sortable by time, readable by note. */
export function buildFolderName(createdAt: string, note: string): string {
  const stamp = createdAt
    .replace(/\.\d+Z$/, "")
    .replace(/[-:]/g, "")
    .replace("T", "-");
  const slug = note
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug ? `${stamp}-${slug}` : stamp;
}
