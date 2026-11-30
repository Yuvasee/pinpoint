import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** A bare Chrome DevTools Protocol client over one page target: enough for the headless checks. */
export class Page {
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private readonly listeners = new Map<string, Array<(params: unknown) => void>>();

  private readonly ws: WebSocket;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p?.reject(new Error(`${msg.error.message} ${msg.error.data ?? ""}`));
        else p?.resolve(msg.result);
      } else for (const fn of this.listeners.get(msg.method) ?? []) fn(msg.params);
    });
  }

  static async connect(port: number): Promise<Page> {
    const target = (await (
      await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })
    ).json()) as {
      webSocketDebuggerUrl: string;
    };
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => {
      ws.addEventListener("open", r, { once: true });
      ws.addEventListener("error", j, { once: true });
    });
    return new Page(ws);
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) =>
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject }),
    );
  }

  on(method: string, fn: (params: unknown) => void): void {
    this.listeners.set(method, [...(this.listeners.get(method) ?? []), fn]);
  }

  async eval<T>(expression: string): Promise<T> {
    const r = await this.send<{
      result: { value: T };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails)
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }

  async waitFor(expression: string, timeoutMs = 15000): Promise<void> {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (await this.eval<boolean>(`Boolean(${expression})`).catch(() => false)) return;
      await sleep(100);
    }
    throw new Error(`timed out waiting for ${expression}`);
  }

  close(): void {
    this.ws.close();
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Headless Chrome with a fresh profile; tab capture is auto-accepted for getDisplayMedia. */
export async function launchChrome(
  port: number,
  size: { width: number; height: number; dpr: number } = { width: 1920, height: 1080, dpr: 1 },
  acceptTabCapture = true,
): Promise<{ proc: ChildProcess; page: Page }> {
  const profile = mkdtempSync(join(process.env.PINPOINT_TMP ?? tmpdir(), "pinpoint-chrome-"));
  const proc = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      ...(acceptTabCapture
        ? ["--auto-accept-this-tab-capture", "--use-fake-ui-for-media-stream"]
        : []),
      "--enable-unsafe-swiftshader",
      `--window-size=${size.width},${size.height}`,
      `--force-device-scale-factor=${size.dpr}`,
    ],
    { stdio: "ignore", detached: true },
  );
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`http://127.0.0.1:${port}/json/version`);
      break;
    } catch {
      await sleep(100);
    }
  }
  return { proc, page: await Page.connect(port) };
}

/** Sizes the window so the page's viewport (not the window) is width × height. */
export async function fitViewport(page: Page, width: number, height: number): Promise<void> {
  const [w, h] = await page.eval<number[]>("[innerWidth, innerHeight]");
  const { windowId, bounds } = await page.send<{
    windowId: number;
    bounds: { width: number; height: number };
  }>("Browser.getWindowForTarget");
  await page.send("Browser.setWindowBounds", {
    windowId,
    bounds: {
      width: bounds.width + width - (w ?? width),
      height: bounds.height + height - (h ?? height),
    },
  });
  await sleep(300);
}

/** Kills Chrome with its helper processes (its own process group only). */
export function killChrome(proc: ChildProcess): void {
  if (proc.pid) {
    try {
      process.kill(-proc.pid, "SIGTERM");
    } catch {
      proc.kill();
    }
  }
}

export async function setViewport(
  page: Page,
  width: number,
  height: number,
  dpr: number,
): Promise<void> {
  await page.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: dpr,
    mobile: false,
  });
}

export async function pressHotkey(
  page: Page,
  code: string,
  key: string,
  shift = true,
): Promise<void> {
  const base = {
    code,
    key,
    modifiers: shift ? 8 : 0,
    windowsVirtualKeyCode: code === "Backquote" ? 192 : 0,
  };
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

/** A freehand loop around (cx, cy), slightly wobbly like a hand. */
export async function drawLoop(
  page: Page,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): Promise<void> {
  const steps = 48;
  const at = (i: number): [number, number] => {
    const a = (i / steps) * Math.PI * 2;
    const wobble = 1 + 0.04 * Math.sin(i * 1.7);
    return [cx + Math.cos(a) * rx * wobble, cy + Math.sin(a) * ry * wobble];
  };
  const [x0, y0] = at(0);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0 });
  await page.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: x0,
    y: y0,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  for (let i = 1; i <= steps; i++) {
    const [x, y] = at(i);
    await page.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x,
      y,
      button: "left",
      buttons: 1,
    });
  }
  const [x1, y1] = at(steps);
  await page.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: x1,
    y: y1,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
}

export async function clickAt(page: Page, x: number, y: number): Promise<void> {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await page.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x,
    y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await page.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x,
    y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
}

/** Centre of an element inside the widget's shadow root. */
export function widgetCentre(page: Page, selector: string): Promise<[number, number]> {
  return page.eval(`(() => {
    const el = document.querySelector("pinpoint-widget").shadowRoot.querySelector(${JSON.stringify(selector)});
    const r = el.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`);
}

export async function screenshot(page: Page): Promise<Buffer> {
  const { data } = await page.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
  return Buffer.from(data, "base64");
}

/** RGBA of image pixels, decoded in the page (Node has no WebP decoder). */
export function readPixels(
  page: Page,
  bytes: Buffer,
  mime: string,
  points: Array<[number, number]>,
): Promise<number[][]> {
  return page.eval(`(async () => {
    const blob = await (await fetch("data:${mime};base64,${bytes.toString("base64")}")).blob();
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext("2d");
    ctx.drawImage(bmp, 0, 0);
    return ${JSON.stringify(points)}.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
  })()`);
}
