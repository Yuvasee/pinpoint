import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createPinpointHandler } from "../src/cloudflare.ts";
import { parseWranglerRows, pullReports, type SqlRunner } from "../src/pull.ts";
import { encodeSubmission, KEY_HEADER } from "../src/wire.ts";
import { FakeD1 } from "./fake-d1.ts";
import { makeSubmission } from "./fixtures.ts";

/**
 * Answers the CLI's statements from the fake D1's tables, the way wrangler would; `damage` lets a
 * test truncate what one file's chunk reads back as.
 */
function runnerOver(db: FakeD1, log: string[], damage?: { name: string; keep: number }): SqlRunner {
  return async (sql) => {
    log.push(sql);
    if (sql.startsWith("SELECT id, report_json"))
      return db.reports.filter((r) => r.fetched_at === null);
    const list = sql.match(
      /^SELECT name, mime, chunk, length\(data\) AS size FROM pinpoint_files WHERE report_id = '([^']+)'/,
    );
    if (list)
      return db.files
        .filter((f) => f.report_id === list[1])
        .map(({ name, mime, chunk, data }) => ({ name, mime, chunk, size: data.byteLength }));
    const one = sql.match(/report_id = '([^']+)' AND name = '([^']+)' AND chunk = (\d+)/);
    if (one) {
      const f = db.files.find(
        (x) => x.report_id === one[1] && x.name === one[2] && x.chunk === Number(one[3]),
      );
      let bytes = Buffer.from(f?.data ?? new ArrayBuffer(0));
      if (damage && damage.name === one[2]) bytes = bytes.subarray(0, damage.keep);
      return [{ hex: bytes.toString("hex").toUpperCase() }];
    }
    const mark = sql.match(
      /^UPDATE pinpoint_reports SET fetched_at = '([^']+)'(, report_json = '\{\}')? WHERE id = '([^']+)'$/,
    );
    if (mark) {
      for (const r of db.reports)
        if (r.id === mark[3]) {
          r.fetched_at = mark[1];
          if (mark[2]) r.report_json = "{}";
        }
      return [];
    }
    const purge = sql.match(/^DELETE FROM pinpoint_files WHERE report_id = '([^']+)'$/);
    if (purge) {
      db.files = db.files.filter((f) => f.report_id !== purge[1]);
      return [];
    }
    throw new Error(`unexpected SQL ${sql}`);
  };
}

async function storeOne(db: FakeD1): Promise<void> {
  await createPinpointHandler()({
    request: new Request("https://app.test/pinpoint", {
      method: "POST",
      body: encodeSubmission(makeSubmission([{ name: "save.bin", bytes: 2_100_000 }])),
      headers: { [KEY_HEADER]: "k" },
    }),
    env: { DB: db, PINPOINT_KEY: "k" },
  });
}

describe("pinpoint pull", () => {
  it("writes the Vite plugin's folder layout, joins chunks, and marks reports fetched", async () => {
    const db = new FakeD1();
    const handler = createPinpointHandler();
    const sub = makeSubmission([{ name: "save.bin", bytes: 2_100_000 }]);
    await handler({
      request: new Request("https://app.test/pinpoint", {
        method: "POST",
        body: encodeSubmission(sub),
        headers: { [KEY_HEADER]: "k" },
      }),
      env: { DB: db, PINPOINT_KEY: "k" },
    });
    const out = await mkdtemp(join(tmpdir(), "pinpoint-pull-"));
    const log: string[] = [];
    const paths = await pullReports(runnerOver(db, log), out);
    expect(paths).toHaveLength(1);
    const dir = paths[0] as string;
    expect((await readdir(dir)).sort()).toEqual(
      [
        "note.md",
        "report.json",
        "save.bin",
        "save.json.gz",
        "screenshot.webp",
        "shape-1.webp",
      ].sort(),
    );
    const save = await readFile(join(dir, "save.bin"));
    expect(save.byteLength).toBe(2_100_000);
    expect(save[1_000_000]).toBe(1_000_000 % 251);
    expect(db.reports[0]?.fetched_at).toMatch(/^\d{4}-/);
    expect(await pullReports(runnerOver(db, log), out)).toEqual([]);
  });

  it("keeps D1's files without --purge", async () => {
    const db = new FakeD1();
    await storeOne(db);
    await pullReports(runnerOver(db, []), await mkdtemp(join(tmpdir(), "pinpoint-pull-")));
    expect(db.files.length).toBeGreaterThan(0);
    expect(db.reports[0]?.report_json).not.toBe("{}");
  });

  it("--purge deletes the files and blanks the JSON once the folder matches, keeping the row", async () => {
    const db = new FakeD1();
    await storeOne(db);
    const before = { ...db.reports[0] };
    const out = await mkdtemp(join(tmpdir(), "pinpoint-pull-"));
    const messages: string[] = [];
    const [dir] = await pullReports(runnerOver(db, []), out, {
      purge: true,
      log: (m) => messages.push(m),
    });
    expect(db.files).toEqual([]);
    const row = db.reports[0];
    expect(row?.report_json).toBe("{}");
    expect(row?.id).toBe(before.id);
    expect(row?.note).toBe(before.note);
    expect(row?.created_at).toBe(before.created_at);
    expect(row?.fetched_at).toMatch(/^\d{4}-/);
    expect((await readFile(join(dir as string, "save.bin"))).byteLength).toBe(2_100_000);
    expect(JSON.parse(await readFile(join(dir as string, "report.json"), "utf8")).note).toBe(
      "door is blocked",
    );
    expect(messages.some((m) => m.includes("purged"))).toBe(true);
  });

  it("--purge leaves D1 alone when a file on disk is short", async () => {
    const db = new FakeD1();
    await storeOne(db);
    const filesBefore = db.files.length;
    const json = db.reports[0]?.report_json;
    const messages: string[] = [];
    await pullReports(
      runnerOver(db, [], { name: "screenshot.webp", keep: 100 }),
      await mkdtemp(join(tmpdir(), "pinpoint-pull-")),
      { purge: true, log: (m) => messages.push(m) },
    );
    expect(db.files).toHaveLength(filesBefore);
    expect(db.reports[0]?.report_json).toBe(json);
    expect(db.reports[0]?.fetched_at).toMatch(/^\d{4}-/);
    expect(messages.join("\n")).toContain("screenshot.webp is 100 bytes on disk, 3000 in D1");
  });

  it("parses wrangler's JSON even after a banner line", () => {
    const stdout = `▲ [WARNING] something\n[\n  {\n    "results": [{ "id": "a" }],\n    "success": true\n  }\n]\n`;
    expect(parseWranglerRows(stdout)).toEqual([{ id: "a" }]);
    expect(() => parseWranglerRows("nothing")).toThrow();
  });
});
