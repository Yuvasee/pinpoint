import { captureDom, TabCapture } from "./capture.ts";
import { sampleDom } from "./dom.ts";
import { annotateFrame, cropImage, encodeImage, extensionOf } from "./draw.ts";
import { measureBbox, measureImageScale } from "./geometry.ts";
import { isEditable, matchesHotkey, parseHotkey } from "./hotkey.ts";
import { buildReport, isSafeFileName, stripParam } from "./report.ts";
import { type PageSelection, readSelection } from "./selection.ts";
import type {
  CaptureMethod,
  PinpointHost,
  PinpointReport,
  Point,
  ReportFile,
  Transport,
} from "./types.ts";
import { DEFAULT_STRINGS, Overlay, type Strings } from "./ui.ts";

export interface PinpointOptions {
  transport: Transport;
  host?: PinpointHost;
  /** Off: no hotkey, no button, open() does nothing. */
  enabled?: boolean;
  /** Modifiers + KeyboardEvent.code; null for none. */
  hotkey?: string | null;
  /** A small floating button in the bottom-left corner. */
  button?: boolean;
  /** "auto" asks for tab capture first and falls back to a DOM snapshot; "dom" never asks. */
  capture?: "auto" | "dom";
  quality?: number;
  strings?: Partial<Strings>;
  /** Query parameter removed from page.url in reports (the access key). */
  keyParam?: string;
}

export interface Pinpoint {
  open(): Promise<void>;
  cancel(): void;
  setEnabled(on: boolean): void;
  destroy(): void;
  readonly isOpen: boolean;
}

export const DEFAULT_HOTKEY = "Shift+Backquote";

export function createPinpoint(options: PinpointOptions): Pinpoint {
  const host = options.host ?? {};
  const hotkey = options.hotkey === null ? null : parseHotkey(options.hotkey ?? DEFAULT_HOTKEY);
  const tab = new TabCapture();
  let enabled = options.enabled ?? true;
  let opening = false;
  let frame: { canvas: HTMLCanvasElement; method: CaptureMethod } | null = null;
  let selection: PageSelection | null = null;
  let scrollAtOpen = { left: 0, top: 0 };

  const strings = { ...DEFAULT_STRINGS, ...options.strings };
  const overlay = new Overlay(strings, {
    onSend: (note, shapes) => void send(note, shapes),
    onCancel: () => finish(),
    onButton: () => void open(),
  });
  overlay.setButtonVisible(enabled && options.button === true);

  const onHotkey = (e: KeyboardEvent): void => {
    if (!enabled || !hotkey || overlay.isOpen || isEditable(e.target)) return;
    if (!matchesHotkey(e, hotkey)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    void open();
  };
  // While open, keys aimed at the page (focus left on the body) must not drive the app underneath.
  const guardKeys = (e: KeyboardEvent): void => {
    if (!overlay.isOpen || e.composedPath().includes(overlay.host)) return;
    e.stopImmediatePropagation();
    if (e.type === "keydown") overlay.handleForeignKey(e);
  };
  window.addEventListener("keydown", onHotkey, true);
  for (const type of ["keydown", "keyup", "keypress"] as const)
    window.addEventListener(type, guardKeys, true);

  async function open(): Promise<void> {
    if (!enabled || opening || overlay.isOpen) return;
    opening = true;
    try {
      // Read first: the host's onOpen, a permission prompt or the widget's focus may clear it.
      selection = readSelection(window.getSelection(), readViewport());
      scrollAtOpen = { left: window.scrollX, top: window.scrollY };
      overlay.setButtonVisible(false);
      await host.onOpen?.();
      frame = await grabTabFrame();
      overlay.open(frame?.canvas ?? null, selection?.box ? [selection.box] : []);
    } catch (error) {
      console.warn("pinpoint: could not open", error);
      overlay.setButtonVisible(enabled && options.button === true);
      host.onClose?.();
    } finally {
      opening = false;
    }
  }

  async function grabTabFrame(): Promise<typeof frame> {
    if (options.capture === "dom") return null;
    await nextFrames(2);
    const canvas = await tab.grab();
    return canvas ? { canvas, method: "display-media" } : null;
  }

  // Not at open: it blocks the main thread for seconds on a large page.
  async function grabDomFrame(): Promise<typeof frame> {
    // The circles are in viewport pixels, and keys or the scrollbar can still scroll the page.
    window.scrollTo({ ...scrollAtOpen, behavior: "instant" });
    // Lets the busy status paint first.
    await nextFrames(2);
    const canvas = await captureDom(host, overlay.host);
    return canvas ? { canvas, method: "dom" } : null;
  }

  function finish(sent = false): void {
    if (!overlay.isOpen) return;
    overlay.close(enabled && options.button === true);
    frame = null;
    selection = null;
    host.onClose?.();
    if (sent) overlay.showToast(strings.sent);
  }

  async function send(note: string, shapes: Point[][]): Promise<void> {
    overlay.setBusy(true);
    try {
      frame ??= await grabDomFrame();
      const submission = await assemble(note, shapes);
      await options.transport(submission);
      finish(true);
    } catch (error) {
      overlay.showError(error instanceof Error ? error.message : String(error));
    }
  }

  async function assemble(
    note: string,
    shapes: Point[][],
  ): Promise<{ report: PinpointReport; files: ReportFile[] }> {
    const viewport = readViewport();
    const files: ReportFile[] = [];
    const crops: (string | null)[] = shapes.map(() => null);
    let screenshot: PinpointReport["screenshot"] = null;
    if (frame) {
      const scale = measureImageScale(frame.canvas, viewport);
      const annotated = annotateFrame(frame.canvas, shapes, scale);
      const full = await encodeImage(annotated, options.quality);
      const file = `screenshot.${extensionOf(full.type)}`;
      files.push({ name: file, mime: full.type, data: full });
      screenshot = { file, width: annotated.width, height: annotated.height, method: frame.method };
      for (const [i, polygon] of shapes.entries()) {
        const crop = await encodeImage(
          cropImage(annotated, measureBbox(polygon), scale),
          options.quality,
        );
        const name = `shape-${i + 1}.${extensionOf(crop.type)}`;
        files.push({ name, mime: crop.type, data: crop });
        crops[i] = name;
      }
    }
    const reportShapes = await Promise.all(
      shapes.map(async (polygon, i) => ({
        polygon,
        crop: crops[i] ?? null,
        dom: sampleDom(polygon, document, { exclude: [overlay.host] }),
        region: await callHost(() =>
          host.describeRegion?.({ polygon, bbox: measureBbox(polygon) }),
        ),
      })),
    );
    const context = await callHost(() => host.context?.());
    const attachments = (await callHost(() => host.attachments?.())) ?? [];
    const errors: string[] = [];
    if (!Array.isArray(attachments)) errors.push(`attachments: ${attachments.error}`);
    const names: string[] = [];
    for (const a of Array.isArray(attachments) ? attachments : []) {
      if (!isSafeFileName(a.name) || files.some((f) => f.name === a.name)) {
        errors.push(`attachment name rejected: ${a.name.slice(0, 100)}`);
        continue;
      }
      const data = typeof a.data === "string" ? new Blob([a.data], { type: a.mime }) : a.data;
      files.push({ name: a.name, mime: a.mime, data });
      names.push(a.name);
    }
    const report = buildReport({
      id: crypto.randomUUID(),
      createdAt: new Date(),
      note,
      page: {
        url: stripParam(window.location.href, options.keyParam ?? "pinpoint"),
        title: document.title,
        viewport,
        dpr: window.devicePixelRatio || 1,
        userAgent: navigator.userAgent,
      },
      screenshot,
      shapes: reportShapes,
      selection: selection && {
        ...selection.info,
        shape: selection.box && isSamePolygon(shapes[0], selection.box) ? 0 : null,
      },
      context,
      attachments: names,
      errors,
    });
    return { report, files };
  }

  return {
    open,
    cancel: () => finish(),
    setEnabled(on) {
      enabled = on;
      if (!on) finish();
      overlay.setButtonVisible(on && options.button === true);
    },
    destroy() {
      finish();
      tab.stop();
      window.removeEventListener("keydown", onHotkey, true);
      for (const type of ["keydown", "keyup", "keypress"] as const)
        window.removeEventListener(type, guardKeys, true);
      overlay.destroy();
    },
    get isOpen() {
      return overlay.isOpen;
    },
  };
}

/** A failing host hook must not lose the user's note: its error goes into the report instead. */
async function callHost<T>(fn: () => T | Promise<T>): Promise<Awaited<T> | { error: string }> {
  try {
    return await fn();
  } catch (error) {
    console.warn("pinpoint: host hook failed", error);
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function readViewport(): { width: number; height: number } {
  return { width: window.innerWidth, height: window.innerHeight };
}

function isSamePolygon(a: readonly Point[] | undefined, b: readonly Point[]): boolean {
  return a?.length === b.length && a.every((p, i) => p[0] === b[i]?.[0] && p[1] === b[i]?.[1]);
}

function nextFrames(n: number): Promise<void> {
  return new Promise((resolve) => {
    // A background tab gets no animation frames.
    setTimeout(resolve, 500);
    const step = (left: number): void => {
      if (left <= 0) resolve();
      else requestAnimationFrame(() => step(left - 1));
    };
    step(n);
  });
}
