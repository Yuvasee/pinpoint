import type { PinpointReport, Submission } from "../src/types.ts";

export function makeReport(note = "door is blocked"): PinpointReport {
  return {
    version: 1,
    id: "3f1d2c4b-1111-4222-8333-944445555666",
    createdAt: "2026-11-27T14:30:05.000Z",
    note,
    page: {
      url: "http://localhost/",
      title: "t",
      viewport: { width: 1280, height: 800 },
      dpr: 2,
      userAgent: "ua",
    },
    screenshot: { file: "screenshot.webp", width: 2560, height: 1600, method: "display-media" },
    shapes: [
      {
        polygon: [
          [0, 0],
          [10, 0],
          [0, 10],
        ],
        bbox: { x: 0, y: 0, width: 10, height: 10 },
        crop: "shape-1.webp",
        dom: [],
        region: { tiles: 4 },
      },
    ],
    context: { seed: 7 },
    attachments: ["save.json.gz"],
    errors: [],
  };
}

export function makeSubmission(extra: Array<{ name: string; bytes: number }> = []): Submission {
  const file = (name: string, mime: string, bytes: number) => ({
    name,
    mime,
    data: new Blob([new Uint8Array(bytes).map((_, i) => i % 251)], { type: mime }),
  });
  return {
    report: makeReport(),
    files: [
      file("screenshot.webp", "image/webp", 3000),
      file("shape-1.webp", "image/webp", 500),
      file("save.json.gz", "application/gzip", 1200),
      ...extra.map((e) => file(e.name, "application/octet-stream", e.bytes)),
    ],
  };
}
