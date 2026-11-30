import { describe, expect, it } from "vitest";
import {
  isPointInPolygon,
  listGridPointsInPolygon,
  mapCssRectToImage,
  measureBbox,
  measureImageScale,
  subdivideSegments,
  thinPoints,
} from "../src/geometry.ts";
import type { Point } from "../src/types.ts";

const square: Point[] = [
  [10, 10],
  [110, 10],
  [110, 110],
  [10, 110],
];

describe("polygon hit-testing", () => {
  it("tells inside from outside", () => {
    expect(isPointInPolygon(50, 50, square)).toBe(true);
    expect(isPointInPolygon(5, 50, square)).toBe(false);
    expect(isPointInPolygon(50, 200, square)).toBe(false);
  });

  it("handles a concave lasso", () => {
    const c: Point[] = [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
      [0, 60],
      [60, 60],
      [60, 40],
      [0, 40],
    ];
    expect(isPointInPolygon(30, 50, c)).toBe(false);
    expect(isPointInPolygon(80, 50, c)).toBe(true);
    expect(isPointInPolygon(30, 20, c)).toBe(true);
  });

  it("grid points all fall inside and stay near the budget", () => {
    const pts = listGridPointsInPolygon(square, 100);
    expect(pts.length).toBeGreaterThan(50);
    expect(pts.length).toBeLessThanOrEqual(110);
    for (const [x, y] of pts) expect(isPointInPolygon(x, y, square)).toBe(true);
  });

  it("a hairline shape still yields one point", () => {
    expect(
      listGridPointsInPolygon([
        [0, 0],
        [1, 0],
        [0, 1],
      ]),
    ).toHaveLength(1);
  });

  it("measures the bbox and thins dense pointer input", () => {
    expect(measureBbox(square)).toEqual({ x: 10, y: 10, width: 100, height: 100 });
    const dense: Point[] = Array.from({ length: 100 }, (_, i) => [i * 0.5, 0]);
    expect(thinPoints(dense, 2).length).toBe(25);
  });
});

describe("DPR mapping", () => {
  it("scales by the real frame size, not devicePixelRatio", () => {
    const scale = measureImageScale({ width: 2560, height: 1600 }, { width: 1280, height: 800 });
    expect(scale).toEqual({ x: 2, y: 2 });
    expect(
      mapCssRectToImage({ x: 100, y: 50, width: 40, height: 20 }, scale, {
        width: 2560,
        height: 1600,
      }),
    ).toEqual({
      x: 200,
      y: 100,
      width: 80,
      height: 40,
    });
  });

  it("pads, rounds outwards and clips to the image", () => {
    const r = mapCssRectToImage(
      { x: 1.3, y: 790.2, width: 10, height: 20 },
      { x: 1.5, y: 1.5 },
      { width: 1920, height: 1200 },
      4,
    );
    expect(r.x).toBe(0);
    expect(r.y).toBe(Math.floor(786.2 * 1.5));
    expect(r.y + r.height).toBe(1200);
    expect(r.width).toBe(Math.ceil(15.3 * 1.5));
  });

  it("fills long segments so no step is longer than the limit", () => {
    const out = subdivideSegments(
      [
        [0, 0],
        [10, 0],
        [10, 3],
      ],
      4,
    );
    expect(out).toEqual([
      [0, 0],
      [10 / 3, 0],
      [20 / 3, 0],
      [10, 0],
      [10, 3],
    ]);
  });
});
