import { getStroke } from "perfect-freehand";
import { mapCssRectToImage, subdivideSegments } from "./geometry.ts";
import type { Point, Rect } from "./types.ts";

export const STROKE_COLOR = "#ff3b5c";
const FILL_COLOR = "rgba(255, 59, 92, 0.10)";
const STROKE_SIZE = 5;

/** Draws the lassos in CSS coordinates; the caller sets the transform to the target's pixels. */
export function drawShapes(
  ctx: CanvasRenderingContext2D,
  shapes: readonly (readonly Point[])[],
  live: readonly Point[] | null = null,
): void {
  shapes.forEach((points, i) => {
    drawLasso(ctx, points, true);
    drawBadge(ctx, points, i + 1);
  });
  if (live && live.length > 1) drawLasso(ctx, live, false);
}

function drawLasso(ctx: CanvasRenderingContext2D, points: readonly Point[], closed: boolean): void {
  if (closed && points.length > 2) {
    ctx.beginPath();
    tracePath(ctx, points);
    ctx.closePath();
    ctx.fillStyle = FILL_COLOR;
    ctx.fill();
  }
  // perfect-freehand pulls each point towards the previous one, so long edges (a box) need filling in.
  const input = subdivideSegments(closed && points[0] ? [...points, points[0]] : points);
  const outline = getStroke(input as unknown as number[][], {
    size: STROKE_SIZE,
    thinning: 0.4,
    // Low streamline keeps the drawn line on the polygon the report stores.
    smoothing: 0.5,
    streamline: 0.2,
    last: closed,
  });
  if (outline.length < 2) return;
  ctx.beginPath();
  tracePath(ctx, outline as unknown as Point[]);
  ctx.closePath();
  ctx.fillStyle = STROKE_COLOR;
  ctx.fill();
}

function tracePath(ctx: CanvasRenderingContext2D, points: readonly Point[]): void {
  for (const [i, [x, y]] of points.entries()) {
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
}

function drawBadge(ctx: CanvasRenderingContext2D, points: readonly Point[], n: number): void {
  const first = points[0];
  if (!first) return;
  const [x, y] = first;
  ctx.beginPath();
  ctx.arc(x, y, 10, 0, Math.PI * 2);
  ctx.fillStyle = STROKE_COLOR;
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.font = "bold 12px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(n), x, y + 0.5);
}

/** A copy of the frame with the shapes drawn at the frame's own pixel scale. */
export function annotateFrame(
  frame: HTMLCanvasElement,
  shapes: readonly (readonly Point[])[],
  scale: { x: number; y: number },
): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = frame.width;
  out.height = frame.height;
  const ctx = out.getContext("2d");
  if (!ctx) return out;
  ctx.drawImage(frame, 0, 0);
  ctx.setTransform(scale.x, 0, 0, scale.y, 0, 0);
  drawShapes(ctx, shapes);
  return out;
}

export function cropImage(
  image: HTMLCanvasElement,
  bbox: Rect,
  scale: { x: number; y: number },
  padding = 24,
): HTMLCanvasElement {
  const r = mapCssRectToImage(bbox, scale, image, padding);
  const out = document.createElement("canvas");
  out.width = Math.max(1, r.width);
  out.height = Math.max(1, r.height);
  out.getContext("2d")?.drawImage(image, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
  return out;
}

/** WebP where the browser encodes it, else JPEG (Safari's toBlob falls back to PNG for WebP). */
export async function encodeImage(canvas: HTMLCanvasElement, quality = 0.85): Promise<Blob> {
  const webp = await toBlob(canvas, "image/webp", quality);
  if (webp?.type === "image/webp") return webp;
  const jpeg = await toBlob(canvas, "image/jpeg", quality);
  if (!jpeg) throw new Error("pinpoint: the browser could not encode the screenshot");
  return jpeg;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export function extensionOf(mime: string): string {
  return mime === "image/webp" ? "webp" : mime === "image/png" ? "png" : "jpg";
}
