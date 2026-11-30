// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureDom } from "../src/capture.ts";

const domToCanvas = vi.fn(async (_node: Node, _options: { sandbox?: HTMLIFrameElement }) => null);
vi.mock("modern-screenshot", () => ({ domToCanvas }));

afterEach(() => {
  vi.unstubAllGlobals();
  domToCanvas.mockClear();
});

describe("DOM snapshot", () => {
  it("hands the library a detached helper iframe in an opaque origin", async () => {
    vi.stubGlobal("origin", "null");
    await captureDom({}, document.createElement("div"));
    const sandbox = domToCanvas.mock.calls[0]?.[1].sandbox;
    expect(sandbox?.tagName).toBe("IFRAME");
    expect(sandbox?.isConnected).toBe(false);
  });

  it("lets the library make its own helper iframe in a normal origin", async () => {
    vi.stubGlobal("origin", "http://localhost:5173");
    await captureDom({}, document.createElement("div"));
    expect(domToCanvas.mock.calls[0]?.[1].sandbox).toBeUndefined();
  });
});
