import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPinpointMiddleware } from "../src/vite.ts";
import { encodeSubmission } from "../src/wire.ts";
import { makeSubmission } from "./fixtures.ts";

let server: Server;
let url: string;
let dir: string;
const seen: string[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "pinpoint-vite-"));
  const handle = createPinpointMiddleware({
    dir,
    maxBytes: 64 * 1024,
    onReport: (p) => seen.push(p),
  });
  server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/__pinpoint`;
});
afterEach(() => new Promise<void>((r) => server.close(() => r())));

describe("Vite middleware", () => {
  it("writes the report folder", async () => {
    const res = await fetch(url, { method: "POST", body: encodeSubmission(makeSubmission()) });
    expect(res.status).toBe(200);
    const { path } = (await res.json()) as { path: string };
    expect(path).toBe(join(dir, "20261127-143005-door-is-blocked"));
    expect(seen).toContain(path);
    expect((await readdir(path)).sort()).toEqual(
      ["note.md", "report.json", "save.json.gz", "screenshot.webp", "shape-1.webp"].sort(),
    );
    const report = JSON.parse(await readFile(join(path, "report.json"), "utf8"));
    expect(report.context).toEqual({ seed: 7 });
    expect((await readFile(join(path, "screenshot.webp"))).byteLength).toBe(3000);
    const note = await readFile(join(path, "note.md"), "utf8");
    expect(note).toContain("door is blocked");
    expect(note).toContain("Shape 1: shape-1.webp");
  });

  it("does not overwrite a folder with the same name", async () => {
    await fetch(url, { method: "POST", body: encodeSubmission(makeSubmission()) });
    const res = await fetch(url, { method: "POST", body: encodeSubmission(makeSubmission()) });
    expect(((await res.json()) as { path: string }).path.endsWith("-2")).toBe(true);
  });

  it("refuses oversize bodies with 413 and bad file names with 400", async () => {
    const big = await fetch(url, {
      method: "POST",
      body: encodeSubmission(makeSubmission([{ name: "big.bin", bytes: 100 * 1024 }])),
    });
    expect(big.status).toBe(413);
    const bad = makeSubmission();
    const form = encodeSubmission(bad);
    form.append("file", new File(["x"], "../evil.sh"));
    expect((await fetch(url, { method: "POST", body: form })).status).toBe(400);
    expect(
      (
        await fetch(url, {
          method: "POST",
          body: "nope",
          headers: { "Content-Type": "text/plain" },
        })
      ).status,
    ).toBe(400);
    expect(await readdir(dir)).toEqual([]);
  });
});
