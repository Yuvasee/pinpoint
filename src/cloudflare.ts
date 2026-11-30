import { decodeSubmission, KEY_HEADER, parseForm, readCapped, WireError } from "./wire.ts";

/** The slice of D1's API the handler uses, so no Cloudflare types are needed to build it. */
export interface D1Like {
  prepare(sql: string): D1StatementLike;
  batch(statements: D1StatementLike[]): Promise<unknown>;
}
export interface D1StatementLike {
  bind(...values: unknown[]): D1StatementLike;
}

export interface PinpointHandlerOptions {
  /** Env name of the D1 binding. */
  binding?: string;
  /** Env name of the secret the widget's key must match. */
  keyEnv?: string;
  maxBytes?: number;
}

interface Context {
  request: Request;
  env: Record<string, unknown>;
}

export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
/** D1 caps a row (and a BLOB) at 2,000,000 bytes; chunks stay well under. */
export const CHUNK_BYTES = 1_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A Pages Functions handler: `export const onRequestPost = createPinpointHandler({...})`. */
export function createPinpointHandler(
  options: PinpointHandlerOptions = {},
): (context: Context) => Promise<Response> {
  const binding = options.binding ?? "DB";
  const keyEnv = options.keyEnv ?? "PINPOINT_KEY";
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  return async ({ request, env }) => {
    const db = env[binding] as D1Like | undefined;
    const expected = env[keyEnv];
    if (!db || typeof expected !== "string" || expected === "")
      return json(503, { error: "pinpoint is not configured" });
    if (!isSameSecret(request.headers.get(KEY_HEADER) ?? "", expected))
      return json(401, { error: "bad key" });
    if (Number(request.headers.get("Content-Length") ?? 0) > maxBytes)
      return json(413, { error: "too large" });
    const body = await readCapped(request.body, maxBytes);
    if (!body) return json(413, { error: "too large" });
    try {
      const form = await parseForm(body, request.headers.get("Content-Type") ?? "");
      const { report, files } = await decodeSubmission(form);
      const id =
        typeof report.id === "string" && UUID.test(report.id) ? report.id : crypto.randomUUID();
      const createdAt = new Date().toISOString();
      const stored = { ...report, id, createdAt };
      const origin = request.headers.get("Origin") ?? new URL(request.url).origin;
      const statements = [
        db
          .prepare(
            "INSERT INTO pinpoint_reports (id, created_at, origin, note, report_json) VALUES (?, ?, ?, ?, ?)",
          )
          .bind(
            id,
            createdAt,
            origin.slice(0, 200),
            report.note.slice(0, 10_000),
            JSON.stringify(stored),
          ),
      ];
      const insertFile = db.prepare(
        "INSERT INTO pinpoint_files (report_id, name, mime, chunk, data) VALUES (?, ?, ?, ?, ?)",
      );
      for (const f of files)
        splitIntoChunks(f.data).forEach((chunk, i) => {
          statements.push(insertFile.bind(id, f.name, f.mime.slice(0, 100), i, chunk));
        });
      await db.batch(statements);
      return json(200, { ok: true, id });
    } catch (error) {
      if (error instanceof WireError) return json(400, { error: error.message });
      // A retry after a lost response: the report is already stored.
      if (/UNIQUE constraint/i.test(String(error))) return json(200, { ok: true, duplicate: true });
      console.error("pinpoint: could not store a report", error);
      return json(500, { error: "could not store" });
    }
  };
}

/** ArrayBuffers, the type D1 stores as BLOB; an empty file still gets its one row. */
export function splitIntoChunks(data: Uint8Array, size = CHUNK_BYTES): ArrayBuffer[] {
  const chunks: ArrayBuffer[] = [];
  for (let at = 0; at < data.byteLength || at === 0; at += size)
    chunks.push(data.slice(at, at + size).buffer);
  return chunks;
}

/** Compares every byte whatever the first mismatch, so the time taken does not leak the key. */
function isSameSecret(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ (b[i] as number);
  return diff === 0;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
