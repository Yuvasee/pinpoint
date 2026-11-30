import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { writeReportFolder } from "./folder.ts";
import { isSafeFileName } from "./report.ts";
import type { PinpointReport } from "./types.ts";
import type { DecodedFile } from "./wire.ts";

/** Runs one SQL statement against the deployed D1 and returns its rows. */
export type SqlRunner = (sql: string) => Promise<Record<string, unknown>[]>;

export interface WranglerOptions {
  db: string;
  /** Command that starts wrangler, split on spaces, e.g. "npx wrangler" or "pnpm exec wrangler". */
  wrangler?: string;
  accountId?: string;
  cwd?: string;
  /** Query the local D1 of `wrangler pages dev` instead of the deployed one. */
  local?: boolean;
}

export function createWranglerRunner(options: WranglerOptions): SqlRunner {
  const [cmd = "npx", ...pre] = (options.wrangler ?? "npx wrangler").split(/\s+/).filter(Boolean);
  const env = { ...process.env };
  if (options.accountId) env.CLOUDFLARE_ACCOUNT_ID = options.accountId;
  return (sql) =>
    new Promise((resolve, reject) => {
      const args = [
        ...pre,
        "d1",
        "execute",
        options.db,
        options.local ? "--local" : "--remote",
        "--json",
        "--command",
        sql,
      ];
      execFile(
        cmd,
        args,
        { env, cwd: options.cwd, maxBuffer: 256 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error) return reject(new Error(`wrangler failed: ${stderr || error.message}`.trim()));
          try {
            resolve(parseWranglerRows(stdout));
          } catch (parseError) {
            reject(parseError);
          }
        },
      );
    });
}

/** `wrangler d1 execute --json` prints an array of statement results, each with `results` rows. */
export function parseWranglerRows(stdout: string): Record<string, unknown>[] {
  // Banners such as "▲ [WARNING] …" may come first; the JSON starts on its own line.
  const start = stdout.search(/^\s*[[{]\s*$|^\s*\[\s*\{/m);
  if (start < 0) throw new Error(`wrangler printed no JSON: ${stdout.slice(0, 200)}`);
  const parsed: unknown = JSON.parse(stdout.slice(start));
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  const rows = (first as { results?: unknown })?.results;
  if (!Array.isArray(rows)) throw new Error("wrangler JSON has no results");
  return rows as Record<string, unknown>[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const quote = (s: string): string => `'${s.replaceAll("'", "''")}'`;

export interface PullOptions {
  /**
   * After a report's folder is written and every file on disk matches its size in D1, delete its
   * pinpoint_files rows and blank report_json; the report row (note, created_at, fetched_at) stays.
   */
  purge?: boolean;
  log?: (message: string) => void;
}

/** Fetches every unfetched report, writes it as a folder, marks it fetched; returns the folders. */
export async function pullReports(
  run: SqlRunner,
  outDir: string,
  options: PullOptions = {},
): Promise<string[]> {
  const log = options.log ?? ((m: string) => console.warn(m));
  const rows = await run(
    "SELECT id, report_json FROM pinpoint_reports WHERE fetched_at IS NULL ORDER BY created_at",
  );
  const written: string[] = [];
  for (const row of rows) {
    const id = String(row.id);
    if (!UUID.test(id)) {
      log(`pinpoint: skipping a report with a malformed id: ${id.slice(0, 60)}`);
      continue;
    }
    const report = JSON.parse(String(row.report_json)) as PinpointReport;
    const { files, sizes } = await fetchFiles(run, id);
    const path = await writeReportFolder(outDir, report, files);
    written.push(path);
    const mismatch = options.purge ? await findMismatch(path, report, sizes) : null;
    if (mismatch) log(`pinpoint: not purging ${id}: ${mismatch}; its data stays in D1`);
    const purge = options.purge === true && mismatch === null;
    const now = quote(new Date().toISOString());
    // Blank the JSON and mark fetched first: if the delete then fails, the leftover rows are only
    // files of a report already safe on disk, and a later purge or manual DELETE can clear them.
    await run(
      `UPDATE pinpoint_reports SET fetched_at = ${now}${purge ? ", report_json = '{}'" : ""} WHERE id = ${quote(id)}`,
    );
    if (purge) {
      await run(`DELETE FROM pinpoint_files WHERE report_id = ${quote(id)}`);
      log(`pinpoint: purged ${id} from D1 (${sizes.size} files)`);
    }
  }
  return written;
}

/** Why the folder does not hold everything D1 has for the report, or null when it does. */
async function findMismatch(
  path: string,
  report: PinpointReport,
  sizes: ReadonlyMap<string, number>,
): Promise<string | null> {
  try {
    const saved = JSON.parse(await readFile(join(path, "report.json"), "utf8")) as PinpointReport;
    if (saved.id !== report.id) return "report.json does not match";
  } catch {
    return "report.json missing or unreadable";
  }
  for (const [name, size] of sizes) {
    if (!isSafeFileName(name)) return `file name ${name.slice(0, 60)} not written`;
    const onDisk = await stat(join(path, name)).then(
      (s) => s.size,
      () => -1,
    );
    if (onDisk !== size) return `${name} is ${onDisk} bytes on disk, ${size} in D1`;
  }
  return null;
}

/** The report's files, and each file's total size as D1 counts it, for checking the copy on disk. */
async function fetchFiles(
  run: SqlRunner,
  id: string,
): Promise<{ files: DecodedFile[]; sizes: Map<string, number> }> {
  const parts = await run(
    `SELECT name, mime, chunk, length(data) AS size FROM pinpoint_files WHERE report_id = ${quote(id)} ORDER BY name, chunk`,
  );
  const byName = new Map<string, { mime: string; chunks: Uint8Array[] }>();
  const sizes = new Map<string, number>();
  // One chunk per query keeps wrangler's JSON output to a few megabytes at most.
  for (const part of parts) {
    const name = String(part.name);
    sizes.set(name, (sizes.get(name) ?? 0) + Number(part.size));
    if (!isSafeFileName(name)) continue;
    const [row] = await run(
      `SELECT hex(data) AS hex FROM pinpoint_files WHERE report_id = ${quote(id)} AND name = ${quote(name)} AND chunk = ${Number(part.chunk)}`,
    );
    const entry = byName.get(name) ?? { mime: String(part.mime), chunks: [] };
    entry.chunks.push(Buffer.from(String(row?.hex ?? ""), "hex"));
    byName.set(name, entry);
  }
  const files = [...byName].map(([name, { mime, chunks }]) => ({
    name,
    mime,
    data: Buffer.concat(chunks),
  }));
  return { files, sizes };
}
