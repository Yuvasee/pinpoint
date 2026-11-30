import { describe, expect, it } from "vitest";
import { createPinpointHandler } from "../src/cloudflare.ts";
import { encodeSubmission, KEY_HEADER } from "../src/wire.ts";
import { FakeD1 } from "./fake-d1.ts";
import { makeSubmission } from "./fixtures.ts";

const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request("https://app.test/pinpoint", { method: "POST", body, headers });

describe("Cloudflare handler", () => {
  const handler = createPinpointHandler({ maxBytes: 5 * 1024 * 1024 });

  it("rejects a missing or wrong key with 401 and stores nothing", async () => {
    const db = new FakeD1();
    const env = { DB: db, PINPOINT_KEY: "s3cret" };
    const body = () => encodeSubmission(makeSubmission());
    expect((await handler({ request: post(body()), env })).status).toBe(401);
    expect((await handler({ request: post(body(), { [KEY_HEADER]: "s3cre" }), env })).status).toBe(
      401,
    );
    expect(
      (await handler({ request: post(body(), { [KEY_HEADER]: "s3cret!" }), env })).status,
    ).toBe(401);
    expect(db.reports).toHaveLength(0);
  });

  it("answers 503 when the key or binding is not configured", async () => {
    const request = post(encodeSubmission(makeSubmission()), { [KEY_HEADER]: "" });
    expect((await handler({ request, env: { DB: new FakeD1() } })).status).toBe(503);
  });

  it("rejects an oversize body with 413", async () => {
    const db = new FakeD1();
    // Pre-encoded: undici's FormData stream throws if a reader cancels it midway.
    const encoded = new Response(
      encodeSubmission(makeSubmission([{ name: "big.bin", bytes: 6 * 1024 * 1024 }])),
    );
    const request = post(await encoded.arrayBuffer(), {
      [KEY_HEADER]: "k",
      "Content-Type": encoded.headers.get("Content-Type") ?? "",
    });
    expect((await handler({ request, env: { DB: db, PINPOINT_KEY: "k" } })).status).toBe(413);
    expect(db.reports).toHaveLength(0);
  });

  it("stores the report and files, chunking a blob over D1's row limit, with no IP", async () => {
    const db = new FakeD1();
    const request = post(
      encodeSubmission(makeSubmission([{ name: "save.bin", bytes: 2_500_000 }])),
      {
        [KEY_HEADER]: "k",
        Origin: "https://app.test",
        "CF-Connecting-IP": "203.0.113.9",
      },
    );
    const res = await handler({ request, env: { DB: db, PINPOINT_KEY: "k" } });
    expect(res.status).toBe(200);
    expect(db.reports).toHaveLength(1);
    const row = db.reports[0] ?? {};
    expect(row.origin).toBe("https://app.test");
    expect(row.note).toBe("door is blocked");
    expect(JSON.stringify(row)).not.toContain("203.0.113.9");
    expect(JSON.parse(String(row.report_json)).id).toBe(row.id);
    const save = db.files.filter((f) => f.name === "save.bin");
    expect(save.map((f) => f.chunk)).toEqual([0, 1, 2]);
    expect(save.reduce((n, f) => n + f.data.byteLength, 0)).toBe(2_500_000);
    expect(db.files.filter((f) => f.name === "screenshot.webp")).toHaveLength(1);
  });

  it("treats a resent report as already stored", async () => {
    const db = new FakeD1();
    const env = { DB: db, PINPOINT_KEY: "k" };
    const send = () =>
      handler({ request: post(encodeSubmission(makeSubmission()), { [KEY_HEADER]: "k" }), env });
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect(db.reports).toHaveLength(1);
  });
});
