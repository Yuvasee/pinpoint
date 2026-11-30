import { buildSelectorPath } from "./dom.ts";
import type { Point, ReportSelection } from "./types.ts";

export const MAX_SELECTION_TEXT = 2000;
const MAX_HEADING_TEXT = 200;
const BOX_PADDING = 4;
const HEADINGS = "h1, h2, h3, h4, h5, h6";

export interface PageSelection {
  info: Omit<ReportSelection, "shape">;
  /** The selection's bounding rect, padded and clipped to the viewport; null when off-screen. */
  box: Point[] | null;
}

/** The page's text selection as one box and its text; null when nothing visible is selected. */
export function readSelection(
  selection: Selection | null,
  viewport: { width: number; height: number },
): PageSelection | null {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const raw = selection.toString();
  if (raw.trim() === "") return null;
  const ranges = Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i));
  let first = ranges[0] as Range;
  let common = first.commonAncestorContainer;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const range of ranges) {
    if (range.compareBoundaryPoints(Range.START_TO_START, first) < 0) first = range;
    common = findCommonAncestor(common, range.commonAncestorContainer);
    const r = range.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    left = Math.min(left, r.left);
    top = Math.min(top, r.top);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  const anchor = asElement(common);
  return {
    info: {
      text: raw.slice(0, MAX_SELECTION_TEXT),
      truncated: raw.length > MAX_SELECTION_TEXT,
      heading: findHeadingAbove(first.startContainer, first.startOffset),
      selector: anchor ? buildSelectorPath(anchor) : "",
    },
    box: clipBox(left, top, right, bottom, viewport),
  };
}

/**
 * The last h1–h6 that starts at or before the boundary point (node, offset); inside a shadow
 * root, its own headings first, then those before its host.
 */
export function findHeadingAbove(node: Node, offset = 0): string | null {
  const doc = node.ownerDocument ?? (node as Document);
  let at: Node | null = node;
  let atOffset = offset;
  while (at) {
    const point = doc.createRange();
    point.setStart(at, atOffset);
    point.collapse(true);
    const root = at.getRootNode() as Document | ShadowRoot;
    let found: Element | null = null;
    for (const h of root.querySelectorAll(HEADINGS)) {
      if (point.comparePoint(h, 0) > 0) break;
      found = h;
    }
    if (found) {
      const text = (found.textContent ?? "").replace(/\s+/g, " ").trim();
      return text.slice(0, MAX_HEADING_TEXT) || null;
    }
    at = root instanceof ShadowRoot ? root.host : null;
    atOffset = 0;
  }
  return null;
}

function clipBox(
  left: number,
  top: number,
  right: number,
  bottom: number,
  viewport: { width: number; height: number },
): Point[] | null {
  const x0 = Math.max(0, left - BOX_PADDING);
  const y0 = Math.max(0, top - BOX_PADDING);
  const x1 = Math.min(viewport.width, right + BOX_PADDING);
  const y1 = Math.min(viewport.height, bottom + BOX_PADDING);
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}

function asElement(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

function findCommonAncestor(a: Node, b: Node): Node {
  let node: Node | null = a;
  while (node && !node.contains(b)) node = node.parentNode;
  return node ?? a;
}
