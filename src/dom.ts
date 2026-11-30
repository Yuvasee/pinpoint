import { listGridPointsInPolygon } from "./geometry.ts";
import type { DomElementInfo, Point } from "./types.ts";

const MAX_TEXT = 120;
const MAX_PATH_DEPTH = 4;
const SKIP_TAGS = new Set(["HTML", "BODY"]);

export interface SampleOptions {
  /** Elements to leave out with everything inside them, e.g. the widget host. */
  exclude?: readonly Element[];
  maxPoints?: number;
  maxElements?: number;
}

/**
 * The page elements under a shape: hit-tested on a grid inside it, deduped, then only the most
 * specific (no element whose descendant was also hit), most-hit first.
 */
export function sampleDom(
  polygon: readonly Point[],
  doc: Document = document,
  options: SampleOptions = {},
): DomElementInfo[] {
  const exclude = options.exclude ?? [];
  const hits = new Map<Element, number>();
  for (const [x, y] of listGridPointsInPolygon(polygon, options.maxPoints ?? 300)) {
    for (const el of doc.elementsFromPoint(x, y)) {
      if (SKIP_TAGS.has(el.tagName) || exclude.some((root) => root.contains(el))) continue;
      hits.set(el, (hits.get(el) ?? 0) + 1);
    }
  }
  const all = [...hits.keys()];
  const leaves = all.filter((el) => !all.some((other) => other !== el && el.contains(other)));
  return leaves
    .sort((a, b) => (hits.get(b) ?? 0) - (hits.get(a) ?? 0))
    .slice(0, options.maxElements ?? 20)
    .map((el) => describeElement(el, hits.get(el) ?? 0));
}

export function describeElement(el: Element, hits: number): DomElementInfo {
  const r = el.getBoundingClientRect();
  const data: Record<string, string> = {};
  for (const attr of el.attributes)
    if (attr.name.startsWith("data-")) data[attr.name.slice(5)] = attr.value.slice(0, MAX_TEXT);
  return {
    selector: buildSelectorPath(el),
    tag: el.tagName.toLowerCase(),
    id: el.id || null,
    classes: [...el.classList],
    data,
    text: trimText(el.textContent ?? ""),
    rect: { x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height) },
    hits,
  };
}

/** A short CSS path: stops at the nearest id, at most a few levels, nth-of-type only when needed. */
export function buildSelectorPath(el: Element): string {
  const parts: string[] = [];
  let node: Element | null = el;
  while (node && parts.length < MAX_PATH_DEPTH && !SKIP_TAGS.has(node.tagName)) {
    if (node.id) {
      parts.unshift(`#${CSS.escape(node.id)}`);
      break;
    }
    parts.unshift(describeStep(node));
    node = node.parentElement;
  }
  return parts.join(" > ");
}

function describeStep(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const classes = [...el.classList].slice(0, 2).map((c) => `.${CSS.escape(c)}`);
  let step = tag + classes.join("");
  const parent = el.parentElement;
  if (parent) {
    const twins = [...parent.children].filter((c) => c.tagName === el.tagName);
    if (twins.length > 1) step += `:nth-of-type(${twins.indexOf(el) + 1})`;
  }
  return step;
}

function trimText(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX_TEXT ? `${flat.slice(0, MAX_TEXT - 1)}…` : flat;
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}
