import { isSafeFileName } from "./report.ts";
import type { PinpointReport, Submission } from "./types.ts";

/** Header the HTTP transport sends the access key in. */
export const KEY_HEADER = "X-Pinpoint-Key";

/** multipart/form-data: a `report` JSON field, then one file field per image or attachment. */
export function encodeSubmission({ report, files }: Submission): FormData {
  const form = new FormData();
  form.set("report", JSON.stringify(report));
  for (const f of files) form.append("file", new File([f.data], f.name, { type: f.mime }));
  return form;
}

export interface DecodedFile {
  name: string;
  mime: string;
  data: Uint8Array;
}

export interface DecodedSubmission {
  report: PinpointReport;
  files: DecodedFile[];
}

export class WireError extends Error {}

/** The server side of encodeSubmission; file names are checked here, before any disk or DB sees them. */
export async function decodeSubmission(form: FormData): Promise<DecodedSubmission> {
  const raw = form.get("report");
  if (typeof raw !== "string") throw new WireError("missing report field");
  let report: PinpointReport;
  try {
    report = JSON.parse(raw);
  } catch {
    throw new WireError("report is not JSON");
  }
  if (typeof report !== "object" || report === null || typeof report.note !== "string")
    throw new WireError("report has no note");
  const files: DecodedFile[] = [];
  const seen = new Set<string>(["report.json", "note.md"]);
  for (const entry of form.getAll("file")) {
    if (typeof entry === "string") throw new WireError("file field is not a file");
    if (!isSafeFileName(entry.name) || seen.has(entry.name))
      throw new WireError(`bad file name: ${entry.name.slice(0, 100)}`);
    seen.add(entry.name);
    files.push({
      name: entry.name,
      mime: entry.type || "application/octet-stream",
      data: new Uint8Array(await entry.arrayBuffer()),
    });
  }
  return { report, files };
}

/** Reads a body up to `maxBytes`; null when it is larger, without buffering the rest. */
export async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array | null> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** Parses a buffered multipart body with the platform's own parser. */
export async function parseForm(body: Uint8Array, contentType: string): Promise<FormData> {
  try {
    return await new Response(body as Uint8Array<ArrayBuffer>, {
      headers: { "Content-Type": contentType },
    }).formData();
  } catch {
    throw new WireError("body is not multipart/form-data");
  }
}
