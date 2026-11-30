import type { Point, Rect } from "./types.ts";

/** Even-odd ray casting; a self-crossing lasso keeps its lobes and drops the overlap. */
export function isPointInPolygon(x: number, y: number, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i] as Point;
    const [xj, yj] = polygon[j] as Point;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function measureBbox(polygon: readonly Point[]): Rect {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [x, y] of polygon) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (polygon.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Points on a regular grid inside the polygon, at most about `maxPoints`; a shape too thin for the
 * grid still yields its bbox centre so it is never empty.
 */
export function listGridPointsInPolygon(polygon: readonly Point[], maxPoints = 400): Point[] {
  const box = measureBbox(polygon);
  const area = Math.max(1, box.width * box.height);
  const step = Math.max(4, Math.sqrt(area / maxPoints));
  const points: Point[] = [];
  for (let y = box.y + step / 2; y < box.y + box.height; y += step)
    for (let x = box.x + step / 2; x < box.x + box.width; x += step)
      if (isPointInPolygon(x, y, polygon)) points.push([x, y]);
  if (points.length === 0) points.push([box.x + box.width / 2, box.y + box.height / 2]);
  return points;
}

/** Drops points closer than `minDistance` to the previous kept one: pointer events come dense. */
export function thinPoints(points: readonly Point[], minDistance = 2): Point[] {
  const kept: Point[] = [];
  for (const p of points) {
    const last = kept[kept.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= minDistance) kept.push(p);
  }
  return kept;
}

/** Image pixels per CSS pixel on each axis, from the real frame size, not devicePixelRatio. */
export function measureImageScale(
  image: { width: number; height: number },
  viewport: { width: number; height: number },
): { x: number; y: number } {
  return { x: image.width / viewport.width, y: image.height / viewport.height };
}

/** A CSS rect padded, scaled into image pixels, rounded outwards and clipped to the image. */
export function mapCssRectToImage(
  rect: Rect,
  scale: { x: number; y: number },
  image: { width: number; height: number },
  padding = 0,
): Rect {
  const x0 = Math.max(0, Math.floor((rect.x - padding) * scale.x));
  const y0 = Math.max(0, Math.floor((rect.y - padding) * scale.y));
  const x1 = Math.min(image.width, Math.ceil((rect.x + rect.width + padding) * scale.x));
  const y1 = Math.min(image.height, Math.ceil((rect.y + rect.height + padding) * scale.y));
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

export function roundPoint([x, y]: Point): Point {
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
}

/** Adds points along each segment so that none is longer than `maxStep`. */
export function subdivideSegments(points: readonly Point[], maxStep = 4): Point[] {
  const out: Point[] = [];
  for (const [i, p] of points.entries()) {
    const prev = points[i - 1];
    if (prev) {
      const n = Math.ceil(Math.hypot(p[0] - prev[0], p[1] - prev[1]) / maxStep);
      for (let k = 1; k < n; k++)
        out.push([prev[0] + ((p[0] - prev[0]) * k) / n, prev[1] + ((p[1] - prev[1]) * k) / n]);
    }
    out.push(p);
  }
  return out;
}
