import type { D1Like, D1StatementLike } from "../src/cloudflare.ts";

interface Stmt extends D1StatementLike {
  sql: string;
  values: unknown[];
}

/** Records batches; enforces D1's 2,000,000-byte BLOB limit and the reports' primary key. */
export class FakeD1 implements D1Like {
  reports: Array<Record<string, unknown>> = [];
  files: Array<{
    report_id: string;
    name: string;
    mime: string;
    chunk: number;
    data: ArrayBuffer;
  }> = [];
  prepare(sql: string): Stmt {
    const make = (values: unknown[]): Stmt => ({ sql, values, bind: (...v: unknown[]) => make(v) });
    return make([]);
  }
  async batch(statements: D1StatementLike[]): Promise<unknown> {
    const reports = [...this.reports];
    const files = [...this.files];
    for (const s of statements as Stmt[]) {
      if (s.sql.startsWith("INSERT INTO pinpoint_reports")) {
        const [id, created_at, origin, note, report_json] = s.values;
        if (reports.some((r) => r.id === id))
          throw new Error("D1_ERROR: UNIQUE constraint failed: pinpoint_reports.id");
        reports.push({ id, created_at, origin, note, report_json, fetched_at: null });
      } else if (s.sql.startsWith("INSERT INTO pinpoint_files")) {
        const [report_id, name, mime, chunk, data] = s.values as [
          string,
          string,
          string,
          number,
          ArrayBuffer,
        ];
        if (!(data instanceof ArrayBuffer)) throw new Error("BLOB must be an ArrayBuffer");
        if (data.byteLength > 2_000_000) throw new Error("D1_ERROR: string or blob too big");
        files.push({ report_id, name, mime, chunk, data });
      } else throw new Error(`unexpected SQL ${s.sql}`);
    }
    this.reports = reports;
    this.files = files;
    return [];
  }
}
