import { drawShapes } from "./draw.ts";
import { measureBbox, thinPoints } from "./geometry.ts";
import type { Point } from "./types.ts";

export interface Strings {
  placeholder: string;
  undo: string;
  clear: string;
  move: string;
  cancel: string;
  send: string;
  sending: string;
  sent: string;
  failed: string;
  button: string;
}

export const DEFAULT_STRINGS: Strings = {
  placeholder: "Circle what you mean and describe it",
  undo: "Undo",
  clear: "Clear",
  move: "Move panel",
  cancel: "Cancel",
  send: "Send",
  sending: "Sending…",
  sent: "Sent",
  failed: "Not sent:",
  button: "Pinpoint feedback",
};

/** Events stopped at the widget so the page under it (hotkeys, camera, outside-click) never sees them. */
const SWALLOWED = [
  "keydown",
  "keyup",
  "keypress",
  "pointerdown",
  "pointerup",
  "pointermove",
  "mousedown",
  "mouseup",
  "click",
  "dblclick",
  "wheel",
  "contextmenu",
  "touchstart",
  "touchmove",
] as const;

const MIN_SHAPE_SIZE = 8;

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
[hidden] { display: none !important; }
.fab {
  position: fixed; left: 16px; bottom: 16px; width: 40px; height: 40px; border-radius: 50%;
  border: 0; background: #1d1f27; color: #fff; font-size: 20px; line-height: 40px; cursor: pointer;
  box-shadow: 0 2px 10px rgba(0,0,0,.35); opacity: .75; pointer-events: auto;
}
.fab:hover { opacity: 1; }
.overlay { position: fixed; inset: 0; pointer-events: auto; cursor: crosshair; }
.ink { touch-action: none; }
.frame, .ink { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.frame { background: rgba(0,0,0,.25); }
.panel {
  position: absolute; left: 50%; bottom: 16px; transform: translateX(-50%);
  width: min(560px, calc(100vw - 32px)); padding: 12px; border-radius: 16px;
  background: rgba(24,26,33,.96); color: #eef0f5; cursor: default;
  box-shadow: 0 8px 32px rgba(0,0,0,.45);
}
.panel.top { top: 16px; bottom: auto; }
textarea {
  width: 100%; min-height: 64px; max-height: 40vh; resize: vertical; padding: 10px 12px;
  border-radius: 12px; border: 1px solid #3a3e4b; background: #11131a; color: inherit;
  font-size: 14px; line-height: 1.4; outline: none; overscroll-behavior: contain;
}
textarea:focus { border-color: #6b7cff; }
.row { display: flex; gap: 8px; align-items: center; margin-top: 10px; }
.status { flex: 1; font-size: 12px; color: #aab0c0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status.error { color: #ff8a9b; }
button.b {
  border: 0; border-radius: 10px; padding: 7px 12px; font-size: 13px; cursor: pointer;
  background: #2b2e3a; color: #eef0f5;
}
button.b:hover { background: #363a49; }
button.b:disabled { opacity: .45; cursor: default; }
button.primary { background: #4f5fff; }
button.primary:hover { background: #6170ff; }
.toast {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); padding: 8px 16px;
  border-radius: 999px; background: rgba(24,26,33,.96); color: #eef0f5; font-size: 13px;
}
`;

export interface OverlayCallbacks {
  onSend(note: string, shapes: Point[][]): void;
  onCancel(): void;
  onButton(): void;
}

/** The widget: a shadow-DOM host with the floating button, the drawing layer and the note panel. */
export class Overlay {
  readonly host: HTMLElement;
  private readonly root: ShadowRoot;
  private readonly fab: HTMLButtonElement;
  private readonly layer: HTMLDivElement;
  private readonly ink: HTMLCanvasElement;
  private readonly panel: HTMLDivElement;
  private readonly note: HTMLTextAreaElement;
  private readonly status: HTMLSpanElement;
  private readonly sendButton: HTMLButtonElement;
  private readonly cancelButton: HTMLButtonElement;
  private readonly toast: HTMLDivElement;
  private frame: HTMLCanvasElement | null = null;
  private shapes: Point[][] = [];
  private live: Point[] | null = null;
  private busy = false;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly strings: Strings;
  private readonly callbacks: OverlayCallbacks;

  constructor(strings: Strings, callbacks: OverlayCallbacks, zIndex = 2147483646) {
    this.strings = strings;
    this.callbacks = callbacks;
    this.host = document.createElement("pinpoint-widget");
    this.host.style.cssText = `position:fixed;inset:0;z-index:${zIndex};pointer-events:none;`;
    this.root = this.host.attachShadow({ mode: "open" });
    this.root.innerHTML = `<style>${CSS}</style>
<button class="fab" hidden></button>
<div class="overlay" hidden>
  <div class="panel">
    <textarea></textarea>
    <div class="row">
      <button class="b" data-act="undo"></button>
      <button class="b" data-act="clear"></button>
      <button class="b" data-act="move">⇅</button>
      <span class="status"></span>
      <button class="b" data-act="cancel"></button>
      <button class="b primary" data-act="send"></button>
    </div>
  </div>
</div>
<div class="toast" hidden></div>`;
    const $ = <T extends Element>(sel: string): T => this.root.querySelector(sel) as T;
    this.fab = $("button.fab");
    this.layer = $("div.overlay");
    this.panel = $("div.panel");
    this.note = $("textarea");
    this.status = $("span.status");
    this.sendButton = $('[data-act="send"]');
    this.toast = $("div.toast");
    this.ink = document.createElement("canvas");
    this.ink.className = "ink";
    this.layer.prepend(this.ink);

    this.fab.textContent = "◎";
    this.fab.title = strings.button;
    this.fab.setAttribute("aria-label", strings.button);
    this.note.placeholder = strings.placeholder;
    $('[data-act="undo"]').textContent = strings.undo;
    $('[data-act="clear"]').textContent = strings.clear;
    $<HTMLButtonElement>('[data-act="move"]').title = strings.move;
    this.cancelButton = $('[data-act="cancel"]');
    this.cancelButton.textContent = strings.cancel;
    this.sendButton.textContent = strings.send;

    for (const type of SWALLOWED) this.host.addEventListener(type, (e) => e.stopPropagation());
    this.fab.addEventListener("click", () => callbacks.onButton());
    this.panel.addEventListener("click", (e) => this.onPanelClick(e));
    this.note.addEventListener("input", () => this.refresh());
    this.root.addEventListener("keydown", (e) => this.onKey(e as KeyboardEvent));
    this.bindDrawing();
    // The snapshot is taken at send, so the page must not scroll under the circles.
    this.layer.addEventListener(
      "wheel",
      (e) => {
        const inNote = e.target === this.note && this.note.scrollHeight > this.note.clientHeight;
        if (!inNote) e.preventDefault();
      },
      { passive: false },
    );
    document.documentElement.append(this.host);
  }

  get isOpen(): boolean {
    return !this.layer.hidden;
  }

  setButtonVisible(on: boolean): void {
    this.fab.hidden = !on;
  }

  /** Shows the frozen frame (or a dim veil without one) and the panel, with `shapes` already drawn. */
  open(frame: HTMLCanvasElement | null, shapes: Point[][] = []): void {
    this.frame?.remove();
    this.frame = frame;
    if (frame) {
      frame.className = "frame";
      this.layer.prepend(frame);
    }
    this.shapes = shapes;
    this.live = null;
    this.note.value = "";
    this.setStatus("");
    this.busy = false;
    this.fab.hidden = true;
    this.layer.hidden = false;
    this.resizeInk();
    this.redraw();
    this.refresh();
    this.note.focus({ preventScroll: true });
  }

  close(buttonVisible: boolean): void {
    this.layer.hidden = true;
    this.frame?.remove();
    this.frame = null;
    this.fab.hidden = !buttonVisible;
  }

  setBusy(busy: boolean): void {
    this.busy = busy;
    this.setStatus(busy ? this.strings.sending : "");
    this.refresh();
  }

  showError(message: string): void {
    this.busy = false;
    this.setStatus(`${this.strings.failed} ${message}`, true);
    this.refresh();
  }

  showToast(text: string): void {
    clearTimeout(this.toastTimer);
    this.toast.textContent = text;
    this.toast.hidden = false;
    this.toastTimer = setTimeout(() => {
      this.toast.hidden = true;
    }, 2000);
  }

  destroy(): void {
    clearTimeout(this.toastTimer);
    this.host.remove();
  }

  private setStatus(text: string, error = false): void {
    this.status.textContent = text;
    this.status.title = text;
    this.status.classList.toggle("error", error);
  }

  private refresh(): void {
    const empty = this.shapes.length === 0 && this.note.value.trim() === "";
    this.sendButton.disabled = this.busy || empty;
    this.cancelButton.disabled = this.busy;
  }

  private onPanelClick(e: Event): void {
    const act = (e.target as HTMLElement).closest("[data-act]")?.getAttribute("data-act");
    if (act === "undo") this.undo();
    else if (act === "clear") {
      this.shapes = [];
      this.redraw();
      this.refresh();
    } else if (act === "move") this.panel.classList.toggle("top");
    else if (act === "cancel") this.callbacks.onCancel();
    else if (act === "send") this.send();
  }

  private onKey(e: KeyboardEvent): void {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") {
      e.preventDefault();
      if (!this.busy) this.callbacks.onCancel();
    } else if (mod && e.key === "Enter") {
      e.preventDefault();
      this.send();
    } else if (mod && e.code === "KeyZ" && e.target !== this.note) {
      e.preventDefault();
      this.undo();
    }
  }

  /** Keys typed while focus is outside the widget (e.g. on the page body) still reach it. */
  handleForeignKey(e: KeyboardEvent): void {
    this.onKey(e);
  }

  private send(): void {
    if (this.sendButton.disabled) return;
    this.callbacks.onSend(
      this.note.value,
      this.shapes.map((s) => [...s]),
    );
  }

  private undo(): void {
    this.shapes.pop();
    this.redraw();
    this.refresh();
  }

  private bindDrawing(): void {
    const ink = this.ink;
    let raf = 0;
    const schedule = (): void => {
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          this.redraw();
        });
    };
    ink.addEventListener("pointerdown", (e) => {
      if (this.busy || e.button !== 0) return;
      ink.setPointerCapture(e.pointerId);
      this.live = [[e.clientX, e.clientY]];
      schedule();
    });
    ink.addEventListener("pointermove", (e) => {
      if (!this.live) return;
      const events = e.getCoalescedEvents?.() ?? [e];
      for (const c of events) this.live.push([c.clientX, c.clientY]);
      schedule();
    });
    const finish = (): void => {
      if (!this.live) return;
      const points = thinPoints(this.live);
      this.live = null;
      const box = measureBbox(points);
      if (points.length >= 3 && Math.max(box.width, box.height) >= MIN_SHAPE_SIZE)
        this.shapes.push(points);
      this.redraw();
      this.refresh();
      this.note.focus({ preventScroll: true });
    };
    ink.addEventListener("pointerup", finish);
    ink.addEventListener("pointercancel", finish);
  }

  private resizeInk(): void {
    const dpr = window.devicePixelRatio || 1;
    this.ink.width = Math.round(window.innerWidth * dpr);
    this.ink.height = Math.round(window.innerHeight * dpr);
  }

  private redraw(): void {
    const ctx = this.ink.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.ink.width, this.ink.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawShapes(ctx, this.shapes, this.live);
  }
}
