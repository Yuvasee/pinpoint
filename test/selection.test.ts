// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinpoint, type Pinpoint } from "../src/pinpoint.ts";
import { findHeadingAbove, MAX_SELECTION_TEXT, readSelection } from "../src/selection.ts";
import type { Submission } from "../src/types.ts";

// happy-dom cannot render a DOM snapshot; no frame means no screenshot, the rest of the report stays.
vi.mock("modern-screenshot", () => ({ domToCanvas: async () => null }));

const viewport = { width: 1000, height: 800 };

/** happy-dom has no layout: every range reports this rect. */
function fakeRangeRect(r: { x: number; y: number; width: number; height: number }): void {
  vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue({
    ...r,
    left: r.x,
    top: r.y,
    right: r.x + r.width,
    bottom: r.y + r.height,
    toJSON: () => r,
  } as DOMRect);
}

function select(node: Node): Selection {
  const range = document.createRange();
  range.selectNodeContents(node);
  const sel = document.getSelection() as Selection;
  sel.removeAllRanges();
  sel.addRange(range);
  return sel;
}

beforeEach(() => {
  document.body.innerHTML = `
    <h1>Guide</h1>
    <section id="setup">
      <h2>Install <small>v2</small></h2>
      <p class="lead">Run the installer twice.</p>
    </section>
    <h2>Later</h2>`;
  document.getSelection()?.removeAllRanges();
});
afterEach(() => vi.restoreAllMocks());

describe("text selection", () => {
  it("becomes one padded box, with its text, heading and element path", () => {
    fakeRangeRect({ x: 100, y: 200, width: 300, height: 40 });
    const p = document.querySelector("p") as Element;
    const got = readSelection(select(p), viewport);
    expect(got?.box).toEqual([
      [96, 196],
      [404, 196],
      [404, 244],
      [96, 244],
    ]);
    expect(got?.info).toEqual({
      text: "Run the installer twice.",
      truncated: false,
      heading: "Install v2",
      selector: "#setup > p.lead",
    });
  });

  it("clips the box to the viewport and drops it when the selection is off-screen", () => {
    const p = document.querySelector("p") as Element;
    fakeRangeRect({ x: -50, y: 700, width: 300, height: 400 });
    expect(readSelection(select(p), viewport)?.box).toEqual([
      [0, 696],
      [254, 696],
      [254, 800],
      [0, 800],
    ]);
    fakeRangeRect({ x: 100, y: 900, width: 300, height: 40 });
    const got = readSelection(select(p), viewport);
    expect(got?.box).toBeNull();
    expect(got?.info.text).toBe("Run the installer twice.");
  });

  it("caps the text at 2,000 characters", () => {
    fakeRangeRect({ x: 0, y: 0, width: 10, height: 10 });
    const p = document.querySelector("p") as Element;
    p.textContent = "a".repeat(MAX_SELECTION_TEXT + 5);
    const got = readSelection(select(p), viewport);
    expect(got?.info.text).toHaveLength(MAX_SELECTION_TEXT);
    expect(got?.info.truncated).toBe(true);
  });

  it("finds the nearest heading at or before the start", () => {
    const [h1, h2, , later] = [...document.querySelectorAll("h1, h2, p")];
    expect(findHeadingAbove((h1 as Element).firstChild as Node)).toBe("Guide");
    expect(findHeadingAbove(h2 as Element)).toBe("Install v2");
    expect(findHeadingAbove((later as Element).firstChild as Node)).toBe("Later");
    document.body.innerHTML = "<p>no headings</p>";
    expect(findHeadingAbove(document.querySelector("p") as Element)).toBeNull();
  });

  it("takes the heading from the exact start point, not just its container", () => {
    fakeRangeRect({ x: 0, y: 0, width: 10, height: 10 });
    const range = document.createRange();
    range.selectNode(document.querySelector("p") as Element); // starts at (section, offset after h2)
    const sel = document.getSelection() as Selection;
    sel.removeAllRanges();
    sel.addRange(range);
    expect(readSelection(sel, viewport)?.info.heading).toBe("Install v2");
  });

  it("looks inside a shadow root first, then before its host", () => {
    const host = document.createElement("div");
    document.querySelector("p")?.after(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<p>before</p><h3>Inside</h3><p>after</p>";
    const [before, , after] = [...shadow.children];
    expect(findHeadingAbove((after as Element).firstChild as Node)).toBe("Inside");
    expect(findHeadingAbove((before as Element).firstChild as Node)).toBe("Install v2");
  });

  it("covers every range of a multi-range selection", () => {
    document.body.innerHTML = `<h2>Top</h2><div id="both"><p id="a">one</p><p id="b">two</p></div>`;
    const rect = (x: number) => ({
      left: x,
      top: 10,
      right: x + 20,
      bottom: 20,
      width: 20,
      height: 10,
    });
    const range = (id: string, x: number) => {
      const r = document.createRange();
      r.selectNodeContents(document.getElementById(id) as Element);
      r.getBoundingClientRect = () => rect(x) as DOMRect;
      return r;
    };
    const ranges = [range("b", 200), range("a", 100)];
    const sel = {
      rangeCount: 2,
      isCollapsed: false,
      toString: () => "two one",
      getRangeAt: (i: number) => ranges[i],
    } as unknown as Selection;
    const got = readSelection(sel, viewport);
    expect(got?.info.selector).toBe("#both");
    expect(got?.info.heading).toBe("Top");
    expect(got?.box?.[0]).toEqual([96, 6]);
    expect(got?.box?.[2]).toEqual([224, 24]);
  });

  it("is nothing when the selection is empty or whitespace", () => {
    expect(readSelection(document.getSelection(), viewport)).toBeNull();
    document.body.innerHTML = "<p>   </p>";
    expect(readSelection(select(document.querySelector("p") as Element), viewport)).toBeNull();
  });
});

describe("opening with a selection", () => {
  let pinpoint: Pinpoint | null = null;
  beforeEach(() => {
    document.elementsFromPoint = () => [];
  });
  afterEach(() => pinpoint?.destroy());

  async function openAndSend(before: (root: ShadowRoot) => void = () => {}): Promise<Submission> {
    let sent: Submission | null = null;
    pinpoint = createPinpoint({
      transport: async (s) => {
        sent = s;
      },
      capture: "dom",
    });
    await pinpoint.open();
    const root = document.querySelector("pinpoint-widget")?.shadowRoot as ShadowRoot;
    const note = root.querySelector("textarea") as HTMLTextAreaElement;
    note.value = "typo here";
    note.dispatchEvent(new Event("input"));
    before(root);
    (root.querySelector('[data-act="send"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(sent).not.toBeNull());
    return sent as unknown as Submission;
  }

  it("sends the box as shape 1 and the selection with it", async () => {
    fakeRangeRect({ x: 100, y: 200, width: 300, height: 40 });
    select(document.querySelector("p") as Element);
    const { report } = await openAndSend();
    expect(report.shapes).toHaveLength(1);
    expect(report.shapes[0]?.bbox).toEqual({ x: 96, y: 196, width: 308, height: 48 });
    expect(report.selection).toEqual({
      text: "Run the installer twice.",
      truncated: false,
      heading: "Install v2",
      selector: "#setup > p.lead",
      shape: 0,
    });
  });

  it("reads the selection before the host's onOpen can clear it", async () => {
    fakeRangeRect({ x: 100, y: 200, width: 300, height: 40 });
    select(document.querySelector("p") as Element);
    let sent: Submission | null = null;
    pinpoint = createPinpoint({
      transport: async (s) => {
        sent = s;
      },
      capture: "dom",
      host: { onOpen: () => document.getSelection()?.removeAllRanges() },
    });
    await pinpoint.open();
    const root = document.querySelector("pinpoint-widget")?.shadowRoot as ShadowRoot;
    (root.querySelector('[data-act="send"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(sent).not.toBeNull());
    expect((sent as unknown as Submission).report.selection?.shape).toBe(0);
  });

  it("keeps the text when the box is undone", async () => {
    fakeRangeRect({ x: 100, y: 200, width: 300, height: 40 });
    select(document.querySelector("p") as Element);
    const { report } = await openAndSend((root) =>
      (root.querySelector('[data-act="undo"]') as HTMLButtonElement).click(),
    );
    expect(report.shapes).toEqual([]);
    expect(report.selection?.shape).toBeNull();
    expect(report.selection?.text).toBe("Run the installer twice.");
  });

  it("without a selection sends no shapes and no selection field", async () => {
    const { report } = await openAndSend();
    expect(report.shapes).toEqual([]);
    expect("selection" in report).toBe(false);
  });
});
