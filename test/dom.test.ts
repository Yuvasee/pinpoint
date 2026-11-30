// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { buildSelectorPath, sampleDom } from "../src/dom.ts";
import type { Point, Rect } from "../src/types.ts";

/** happy-dom has no layout: hit-testing is faked from fixed rects, topmost (deepest) first. */
function fakeLayout(rects: Map<Element, Rect>): void {
  document.elementsFromPoint = (x: number, y: number) => {
    const hit = [...rects]
      .filter(([, r]) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)
      .map(([el]) => el);
    const depth = (el: Element): number => (el.parentElement ? 1 + depth(el.parentElement) : 0);
    return [...hit.sort((a, b) => depth(b) - depth(a)), document.body, document.documentElement];
  };
  for (const [el, r] of rects)
    el.getBoundingClientRect = () =>
      ({
        ...r,
        top: r.y,
        left: r.x,
        right: r.x + r.width,
        bottom: r.y + r.height,
        toJSON: () => r,
      }) as DOMRect;
}

const box = (x: number, y: number, w: number, h: number): Point[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

describe("DOM sampling", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <main id="app">
        <section class="panel wide">
          <button class="btn primary" data-action="dig" data-room="7">  Dig
             here   now </button>
          <span class="label">${"x".repeat(200)}</span>
        </section>
        <div class="other"></div>
      </main>
      <pinpoint-widget></pinpoint-widget>`;
  });

  it("keeps the most specific elements, most hit first, and skips the widget", () => {
    const main = document.querySelector("main") as Element;
    const section = document.querySelector("section") as Element;
    const button = document.querySelector("button") as Element;
    const span = document.querySelector("span") as Element;
    const widget = document.querySelector("pinpoint-widget") as Element;
    fakeLayout(
      new Map<Element, Rect>([
        [main, { x: 0, y: 0, width: 1000, height: 1000 }],
        [section, { x: 0, y: 0, width: 500, height: 500 }],
        [button, { x: 10, y: 10, width: 100, height: 40 }],
        [span, { x: 10, y: 60, width: 50, height: 20 }],
        [widget, { x: 0, y: 0, width: 1000, height: 1000 }],
      ]),
    );
    const dom = sampleDom(box(0, 0, 120, 90), document, { exclude: [widget] });
    expect(dom.map((d) => d.tag)).toEqual(["button", "span"]);
    const [b, s] = dom;
    expect(b?.selector).toBe("#app > section.panel.wide > button.btn.primary");
    expect(b?.data).toEqual({ action: "dig", room: "7" });
    expect(b?.text).toBe("Dig here now");
    expect(b?.classes).toEqual(["btn", "primary"]);
    expect(b?.rect).toEqual({ x: 10, y: 10, width: 100, height: 40 });
    expect((b?.hits ?? 0) > (s?.hits ?? 0)).toBe(true);
    expect(s?.text.length).toBe(120);
    expect(s?.text.endsWith("…")).toBe(true);
  });

  it("falls back to the containing element when no leaf is hit", () => {
    const section = document.querySelector("section") as Element;
    fakeLayout(new Map([[section, { x: 0, y: 0, width: 500, height: 500 }]]));
    expect(sampleDom(box(300, 300, 50, 50)).map((d) => d.tag)).toEqual(["section"]);
  });

  it("adds nth-of-type only between same-tag siblings", () => {
    document.body.innerHTML = `<ul><li>a</li><li class="x">b</li></ul><p>c</p>`;
    expect(buildSelectorPath(document.querySelector("li.x") as Element)).toBe(
      "ul > li.x:nth-of-type(2)",
    );
    expect(buildSelectorPath(document.querySelector("p") as Element)).toBe("p");
  });
});
