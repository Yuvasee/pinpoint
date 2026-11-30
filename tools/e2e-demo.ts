/**
 * Headless check of the whole flow on the demo page: hotkey, lasso, note, send, then the saved
 * report's pixels (DPR alignment, widget absent, WebGL canvas present) and DOM context.
 * Usage: node tools/e2e-demo.ts <out-dir>   (env: CDP_PORT=9460, PORT=4189)
 */
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  clickAt,
  drawLoop,
  fitViewport,
  killChrome,
  launchChrome,
  pressHotkey,
  readPixels,
  screenshot,
  sleep,
  widgetCentre,
} from "./cdp.ts";

const out = resolve(process.argv[2] ?? ".pinpoint/e2e");
const cdpPort = Number(process.env.CDP_PORT ?? 9460);
const port = Number(process.env.PORT ?? 4189);
const reports = resolve(".pinpoint/reports");
mkdirSync(out, { recursive: true });
rmSync(reports, { recursive: true, force: true });
mkdirSync(reports, { recursive: true });

const server = spawn("pnpm", ["-s", "demo"], {
  env: { ...process.env, PORT: String(port) },
  stdio: "ignore",
  detached: true,
});
let chrome: Awaited<ReturnType<typeof launchChrome>> | null = null;
const results: Array<{ run: string; check: string; ok: boolean; detail: string }> = [];
const check = (run: string, name: string, ok: boolean, detail = ""): void => {
  results.push({ run, check: name, ok, detail });
};

try {
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(`http://localhost:${port}/`).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await sleep(200);
  }
  const runs = [
    { name: "1280x800@2-auto", w: 1280, h: 800, dpr: 2, query: "" },
    { name: "1920x1080@1-auto", w: 1920, h: 1080, dpr: 1, query: "" },
    { name: "1280x800@2-dom", w: 1280, h: 800, dpr: 2, query: "?capture=dom" },
  ];
  for (const run of runs) {
    // A real window per size: viewport emulation does not resize what tab capture sees.
    if (chrome) killChrome(chrome.proc);
    await sleep(300);
    chrome = await launchChrome(cdpPort, { width: run.w, height: run.h, dpr: run.dpr });
    const page = chrome.page;
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Page.navigate", { url: `http://localhost:${port}/${run.query}` });
    await page.waitFor("window.pinpoint");
    await fitViewport(page, run.w, run.h);
    const vp = await page.eval<number[]>("[innerWidth, innerHeight, devicePixelRatio]");
    check(
      run.name,
      "window",
      vp[0] === run.w && vp[1] === run.h && vp[2] === run.dpr,
      vp.join(" "),
    );
    await page.send("Page.navigate", { url: `http://localhost:${port}/${run.query}` });
    await page.waitFor("window.pinpoint");
    await sleep(300);
    const before = new Set(readdirSync(reports, { withFileTypes: true }).map((d) => d.name));
    await pressHotkey(page, "Backquote", "~");
    await page.waitFor("window.pinpoint.isOpen", 20000);
    await sleep(200);
    // The red square is at CSS (200..300, 300..400).
    await drawLoop(page, 250, 350, 80, 75);
    await page.send("Input.insertText", { text: "The red square should be blue" });
    await sleep(150);
    writeFileSync(join(out, `demo-${run.name}-overlay.png`), await screenshot(page));
    const [sx, sy] = await widgetCentre(page, '[data-act="send"]');
    await clickAt(page, sx, sy);
    await page.waitFor("!window.pinpoint.isOpen", 20000);
    writeFileSync(join(out, `demo-${run.name}-sent.png`), await screenshot(page));
    await sleep(300);
    const folder = readdirSync(reports).find((n) => !before.has(n));
    check(run.name, "report folder written", Boolean(folder), folder ?? "none");
    if (!folder) continue;
    const dir = join(reports, folder);
    const report = JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
    const shot = report.screenshot;
    check(run.name, "capture method", true, shot?.method ?? "none");
    check(
      run.name,
      "screenshot = viewport × dpr",
      Math.abs(shot.width - run.w * run.dpr) <= 2 && Math.abs(shot.height - run.h * run.dpr) <= 2,
      `${shot.width}×${shot.height}`,
    );
    const scale = shot.width / run.w;
    const mime = shot.file.endsWith(".webp") ? "image/webp" : "image/jpeg";
    const full = readFileSync(join(dir, shot.file));
    const shape = report.shapes[0];
    const stroke = shape.polygon[12];
    const near: Array<[number, number]> = [];
    for (let dx = -2; dx <= 2; dx++)
      for (let dy = -2; dy <= 2; dy++)
        near.push([Math.round((stroke[0] + dx) * scale), Math.round((stroke[1] + dy) * scale)]);
    const strokePixels = await readPixels(page, full, mime, near);
    const edge =
      strokePixels.find((p) => p[0] > 200 && p[1] < 120 && p[2] > 50) ?? strokePixels[12];
    const [red, panelSpot, gl, fab] = await readPixels(page, full, mime, [
      [Math.round(250 * scale), Math.round(350 * scale)],
      [Math.round((run.w / 2) * scale), Math.round((run.h - 50) * scale)],
      await page.eval<[number, number]>(
        `(() => { const r = document.getElementById("cgl").getBoundingClientRect(); return [Math.round((r.x + r.width / 2) * ${scale}), Math.round((r.y + r.height / 2) * ${scale})]; })()`,
      ),
      [Math.round(36 * scale), Math.round((run.h - 36) * scale)],
    ]);
    const isRed = (p?: number[]) => !!p && p[0] > 200 && p[1] < 70 && p[2] < 70;
    check(run.name, "red square under its CSS spot × dpr", isRed(red), JSON.stringify(red));
    check(
      run.name,
      "lasso stroke within 2 CSS px of its polygon",
      !!edge && edge[0] > 200 && edge[1] < 120,
      JSON.stringify(edge),
    );
    check(
      run.name,
      "widget panel not in the screenshot",
      !!panelSpot && panelSpot[0] > 150,
      JSON.stringify(panelSpot),
    );
    check(
      run.name,
      "floating button not in the screenshot",
      !!fab && fab[0] > 150,
      JSON.stringify(fab),
    );
    check(
      run.name,
      "WebGL canvas not blank",
      !!gl && gl[2] > 150 && gl[0] < 120,
      JSON.stringify(gl),
    );
    const box = shape.bbox;
    const cropX = Math.max(0, Math.floor((box.x - 24) * scale));
    const cropY = Math.max(0, Math.floor((box.y - 24) * scale));
    const [cropRed] = await readPixels(page, readFileSync(join(dir, shape.crop)), mime, [
      [Math.round(250 * scale) - cropX, Math.round(350 * scale) - cropY],
    ]);
    check(
      run.name,
      "crop aligned (red at the square's spot)",
      isRed(cropRed),
      JSON.stringify(cropRed),
    );
    const dom = shape.dom.map((d: { selector: string }) => d.selector);
    check(
      run.name,
      "DOM context names the square",
      shape.dom.some((d: { data: Record<string, string> }) => d.data.thing === "red-square"),
      dom.join(" | "),
    );
    check(
      run.name,
      "host region + context + attachment",
      shape.region?.demo === true &&
        report.context?.app === "demo" &&
        readdirSync(dir).includes("state.json"),
      JSON.stringify(shape.region),
    );
    const sizes = readdirSync(dir).map((f) => `${f} ${readFileSync(join(dir, f)).byteLength}`);
    check(run.name, "files", true, sizes.join(", "));
    // Esc cancels and resumes the host.
    await pressHotkey(page, "Backquote", "~");
    await page.waitFor("window.pinpoint.isOpen");
    await page.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      code: "Escape",
      key: "Escape",
      windowsVirtualKeyCode: 27,
    });
    await page.waitFor("!window.pinpoint.isOpen");
    check(run.name, "Esc cancels", true);

    // Text selection, opened by the hotkey and by the floating button.
    for (const via of ["hotkey", "button"] as const) {
      const tag = `${run.name}-selection-${via}`;
      const [text, x, y, w, h] = await page.eval<[string, number, number, number, number]>(`(() => {
        const t = document.querySelector("#notes p").firstChild;
        const r = document.createRange();
        r.setStart(t, 7);
        r.setEnd(t, t.length - 60);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
        const b = r.getBoundingClientRect();
        return [s.toString(), b.x, b.y, b.width, b.height];
      })()`);
      const seen = new Set(readdirSync(reports));
      if (via === "hotkey") await pressHotkey(page, "Backquote", "~");
      else await clickAt(page, 36, run.h - 36);
      await page.waitFor("window.pinpoint.isOpen", 20000);
      await sleep(200);
      await page.send("Input.insertText", { text: `selected via ${via}` });
      await sleep(150);
      writeFileSync(join(out, `demo-${tag}-overlay.png`), await screenshot(page));
      const [bx, by] = await widgetCentre(page, '[data-act="send"]');
      await clickAt(page, bx, by);
      await page.waitFor("!window.pinpoint.isOpen", 20000);
      await sleep(300);
      const name = readdirSync(reports).find((n) => !seen.has(n));
      check(tag, "report folder written", Boolean(name), name ?? "none");
      if (!name) continue;
      const rep = JSON.parse(readFileSync(join(reports, name, "report.json"), "utf8"));
      const sel = rep.selection;
      check(tag, "selection text", sel?.text === text, JSON.stringify(sel?.text?.slice(0, 40)));
      check(tag, "selection heading", sel?.heading === "Notes", String(sel?.heading));
      check(tag, "selection path", sel?.selector === "#notes > p.lead", String(sel?.selector));
      check(tag, "one box, shape 1", sel?.shape === 0 && rep.shapes.length === 1, "");
      const bb = rep.shapes[0]?.bbox;
      const want = { x: x - 4, y: y - 4, width: w + 8, height: h + 8 };
      check(
        tag,
        "box = selection rect + 4 px",
        !!bb &&
          Math.abs(bb.x - want.x) <= 1 &&
          Math.abs(bb.y - want.y) <= 1 &&
          Math.abs(bb.width - want.width) <= 1 &&
          Math.abs(bb.height - want.height) <= 1,
        `${JSON.stringify(bb)} vs rect ${[x, y, w, h].map(Math.round).join(",")}`,
      );
      if (!bb || !rep.screenshot) continue;
      const s = rep.screenshot.width / run.w;
      const ring: Array<[number, number]> = [];
      const edges: Array<[number, number]> = [
        [bb.x + bb.width / 2, bb.y],
        [bb.x + bb.width, bb.y + bb.height / 2],
        [bb.x + bb.width / 2, bb.y + bb.height],
        [bb.x, bb.y + bb.height / 2],
      ];
      for (const [ex, ey] of edges)
        for (let d = -2; d <= 2; d++)
          ring.push(
            [Math.round(ex * s), Math.round((ey + d) * s)],
            [Math.round((ex + d) * s), Math.round(ey * s)],
          );
      const px = await readPixels(
        page,
        readFileSync(join(reports, name, rep.screenshot.file)),
        rep.screenshot.file.endsWith(".webp") ? "image/webp" : "image/jpeg",
        ring,
      );
      const red = (p?: number[]) => !!p && p[0] > 200 && p[1] < 120;
      const perEdge = edges.map((_, i) => px.slice(i * 10, i * 10 + 10).some(red));
      check(tag, "stroke on all four box edges", perEdge.every(Boolean), perEdge.join(" "));
    }
  }
} catch (error) {
  check("all", "run", false, String(error));
} finally {
  chrome?.page.close();
  if (chrome) killChrome(chrome.proc);
  if (server.pid) process.kill(-server.pid);
}
for (const r of results)
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.run.padEnd(18)} ${r.check.padEnd(40)} ${r.detail}`);
writeFileSync(join(out, "demo-results.json"), JSON.stringify(results, null, 2));
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
