// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";
import { captureDom } from "../src/capture.ts";
import { createPinpoint } from "../src/pinpoint.ts";

vi.mock("../src/capture.ts", () => ({
  captureDom: vi.fn(async () => null),
  TabCapture: class {
    async grab() {
      return null;
    }
    stop() {}
  },
}));

function sendNote(): void {
  const root = document.querySelector("pinpoint-widget")?.shadowRoot;
  const note = root?.querySelector("textarea") as HTMLTextAreaElement;
  note.value = "too slow";
  note.dispatchEvent(new Event("input"));
  root?.querySelector<HTMLButtonElement>('[data-act="send"]')?.click();
}

test("opens without the DOM snapshot and takes it at send", async () => {
  const transport = vi.fn(async () => {});
  const pinpoint = createPinpoint({ transport, capture: "dom" });
  await pinpoint.open();
  expect(pinpoint.isOpen).toBe(true);
  expect(captureDom).not.toHaveBeenCalled();

  sendNote();

  await vi.waitFor(() => expect(transport).toHaveBeenCalledOnce());
  expect(captureDom).toHaveBeenCalledOnce();
  pinpoint.destroy();
});

test("sends from a tab that gets no animation frames, at the scroll of the open", async () => {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  const scrollTo = vi.spyOn(window, "scrollTo");
  const transport = vi.fn(async () => {});
  const pinpoint = createPinpoint({ transport, capture: "dom" });
  window.scrollTo(0, 700);
  await pinpoint.open();
  window.scrollTo(0, 900);
  sendNote();

  await vi.waitFor(() => expect(transport).toHaveBeenCalledOnce(), { timeout: 3000 });
  expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 700, behavior: "instant" });
  pinpoint.destroy();
  vi.unstubAllGlobals();
});
