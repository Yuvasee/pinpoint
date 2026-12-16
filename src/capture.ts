import { snapshotViewport } from "./snapshot.ts";
import type { CaptureMethod, PinpointHost } from "./types.ts";

export interface Frame {
  canvas: HTMLCanvasElement;
  method: Exclude<CaptureMethod, "none">;
}

type DisplayMediaOptions = DisplayMediaStreamOptions & {
  preferCurrentTab?: boolean;
  selfBrowserSurface?: "include" | "exclude";
};

/**
 * Tab capture via getDisplayMedia. The stream is kept for the page's life, so the browser asks
 * once; a refusal is remembered so the next open goes straight to the DOM fallback.
 */
export class TabCapture {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private refused = false;
  private readonly stopOnHide = (): void => this.stop();

  get available(): boolean {
    return (
      !this.refused &&
      typeof navigator !== "undefined" &&
      typeof navigator.mediaDevices?.getDisplayMedia === "function"
    );
  }

  async grab(): Promise<HTMLCanvasElement | null> {
    if (!this.available) return null;
    try {
      const video = await this.ensureVideo();
      await waitForFreshFrame(video);
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d")?.drawImage(video, 0, 0);
      return canvas.width > 0 ? canvas : null;
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotAllowedError") this.refused = true;
      this.stop();
      return null;
    }
  }

  stop(): void {
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    if (this.video) this.video.srcObject = null;
    this.video = null;
    window.removeEventListener("pagehide", this.stopOnHide);
  }

  private async ensureVideo(): Promise<HTMLVideoElement> {
    const live = this.stream?.getVideoTracks().some((t) => t.readyState === "live");
    if (this.video && live) return this.video;
    this.stop();
    const options: DisplayMediaOptions = {
      video: {
        displaySurface: "browser",
        width: { ideal: Math.round(window.innerWidth * (window.devicePixelRatio || 1)) },
        height: { ideal: Math.round(window.innerHeight * (window.devicePixelRatio || 1)) },
        frameRate: { ideal: 5 },
      },
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: "include",
    };
    const stream = await navigator.mediaDevices.getDisplayMedia(options);
    const track = stream.getVideoTracks()[0];
    track?.addEventListener("ended", () => this.stop());
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    this.stream = stream;
    this.video = video;
    window.addEventListener("pagehide", this.stopOnHide);
    return video;
  }
}

/** The picture may lag the page by a frame; wait for one painted after this call. */
function waitForFreshFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => resolve();
    const timer = setTimeout(done, 300);
    if ("requestVideoFrameCallback" in video)
      video.requestVideoFrameCallback(() => {
        clearTimeout(timer);
        done();
      });
  });
}

/**
 * Fallback: a DOM snapshot of the viewport. A page the fast copy cannot draw goes through
 * modern-screenshot, which inlines every element's styles and takes many seconds on a long page.
 */
export async function captureDom(
  host: PinpointHost,
  exclude: Element,
): Promise<HTMLCanvasElement | null> {
  const toDataUrl = (canvas: HTMLCanvasElement): string =>
    convertImageToDataUrl(host.captureCanvas?.(canvas) ?? canvas);
  try {
    return await snapshotViewport(exclude, readPageBackground(), toDataUrl);
  } catch (error) {
    console.warn("pinpoint: fast snapshot failed", error);
    return captureWithModernScreenshot(host, exclude);
  }
}

/**
 * Canvases are swapped for the host's capture of them during the snapshot, since a WebGL canvas
 * without preserveDrawingBuffer reads back blank.
 */
async function captureWithModernScreenshot(
  host: PinpointHost,
  exclude: Element,
): Promise<HTMLCanvasElement | null> {
  const { domToCanvas } = await import("modern-screenshot");
  const restore: Array<() => void> = [];
  try {
    for (const canvas of document.querySelectorAll("canvas")) {
      const captured = host.captureCanvas?.(canvas);
      if (!captured) continue;
      const url = convertImageToDataUrl(captured);
      // An own property shadows the prototype's toDataURL, which modern-screenshot calls to clone it.
      canvas.toDataURL = () => url;
      restore.push(() => Reflect.deleteProperty(canvas, "toDataURL"));
    }
    const width = window.innerWidth;
    const height = window.innerHeight;
    return await domToCanvas(document.documentElement, {
      width,
      height,
      // The page background is the canvas's, not the root box's: without it a short page has a transparent bottom.
      backgroundColor: readPageBackground(),
      scale: window.devicePixelRatio || 1,
      filter: (node) => node !== exclude,
      style: { transform: `translate(${-window.scrollX}px, ${-window.scrollY}px)` },
      // In an opaque origin (a sandboxed page) the library's own helper iframe is cross-origin and throws;
      // a detached one has no window, so the library skips its default-style lookup.
      ...(self.origin === "null" ? { sandbox: document.createElement("iframe") } : {}),
    });
  } catch (error) {
    console.warn("pinpoint: DOM snapshot failed", error);
    return null;
  } finally {
    for (const undo of restore) undo();
  }
}

function readPageBackground(): string {
  for (const el of [document.documentElement, document.body]) {
    const color = el ? getComputedStyle(el).backgroundColor : "";
    if (color && color !== "transparent" && !/rgba\(.*,\s*0\)$/.test(color)) return color;
  }
  return "#ffffff";
}

function convertImageToDataUrl(image: HTMLCanvasElement | ImageBitmap): string {
  if (image instanceof HTMLCanvasElement) return image.toDataURL();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext("2d")?.drawImage(image, 0, 0);
  return canvas.toDataURL();
}
