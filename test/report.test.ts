import { describe, expect, it } from "vitest";
import { renderNote } from "../src/folder.ts";
import { buildFolderName, buildReport, isSafeFileName, stripParam } from "../src/report.ts";
import { makeReport } from "./fixtures.ts";

const page = {
  url: "https://example.test/",
  title: "t",
  viewport: { width: 1280, height: 800 },
  dpr: 2,
  userAgent: "ua",
};

describe("report assembly", () => {
  it("rounds polygons, derives bboxes and versions the report", () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    const r = buildReport({
      id: "id-1",
      createdAt: new Date("2026-11-27T14:30:05.123Z"),
      note: "  door blocked \n",
      page,
      screenshot: { file: "screenshot.webp", width: 2560, height: 1600, method: "display-media" },
      shapes: [
        {
          polygon: [
            [10.04, 20.06],
            [50.55, 20],
            [30, 60.94],
          ],
          crop: "shape-1.webp",
          dom: [],
          region: { tiles: 3, fn: () => 1 },
        },
        {
          polygon: [
            [0, 0],
            [1, 1],
            [0, 1],
          ],
          crop: null,
          dom: [],
          region: cycle,
        },
      ],
      context: undefined,
      attachments: ["save.json.gz"],
    });
    expect(r.version).toBe(1);
    expect(r.note).toBe("door blocked");
    expect(r.createdAt).toBe("2026-11-27T14:30:05.123Z");
    expect(r.shapes[0]?.polygon).toEqual([
      [10, 20.1],
      [50.6, 20],
      [30, 60.9],
    ]);
    expect(r.shapes[0]?.bbox).toEqual({ x: 10, y: 20, width: 41, height: 41 });
    expect(r.shapes[0]?.region).toEqual({ tiles: 3 });
    expect(r.shapes[1]?.region).toMatchObject({
      error: expect.stringContaining("not JSON-serialisable"),
    });
    expect(r.context).toBeNull();
    expect(r.errors).toEqual([]);
    expect(() => JSON.stringify(r)).not.toThrow();
  });

  it("names folders by time and note", () => {
    expect(buildFolderName("2026-11-27T14:30:05.123Z", "The door — is blocked!")).toBe(
      "20261127-143005-the-door-is-blocked",
    );
    expect(buildFolderName("2026-11-27T14:30:05.123Z", "Дверь заблокирована")).toBe(
      "20261127-143005-дверь-заблокирована",
    );
    expect(buildFolderName("2026-11-27T14:30:05.123Z", "  ")).toBe("20261127-143005");
  });

  it("strips the key from the page URL and refuses unsafe file names", () => {
    expect(stripParam("https://a.test/?x=1&pinpoint=secret#h", "pinpoint")).toBe(
      "https://a.test/?x=1#h",
    );
    expect(isSafeFileName("shape-1.webp")).toBe(true);
    for (const bad of ["../x", "a/b", ".hidden", "", "a..b", "x".repeat(101)])
      expect(isSafeFileName(bad)).toBe(false);
  });

  it("lists the selected text in note.md, short", () => {
    const report = makeReport();
    expect(renderNote(report)).not.toContain("Selected text");
    report.selection = {
      text: `Run the\n installer ${"x".repeat(400)}`,
      truncated: false,
      heading: "Install",
      selector: "p",
      shape: 0,
    };
    const line = renderNote(report)
      .split("\n")
      .find((l) => l.startsWith("- Selected text"));
    expect(line).toMatch(/^- Selected text \(shape 1\) under "Install": "Run the installer x+…"$/);
    expect(line?.length).toBeLessThan(360);
  });
});
