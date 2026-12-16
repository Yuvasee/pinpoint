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

test("opens without the DOM snapshot and takes it at send", async () => {
  const transport = vi.fn(async () => {});
  const pinpoint = createPinpoint({ transport, capture: "dom" });
  await pinpoint.open();
  expect(pinpoint.isOpen).toBe(true);
  expect(captureDom).not.toHaveBeenCalled();

  const root = document.querySelector("pinpoint-widget")?.shadowRoot;
  const note = root?.querySelector("textarea") as HTMLTextAreaElement;
  note.value = "too slow";
  note.dispatchEvent(new Event("input"));
  root?.querySelector<HTMLButtonElement>('[data-act="send"]')?.click();

  await vi.waitFor(() => expect(transport).toHaveBeenCalledOnce());
  expect(captureDom).toHaveBeenCalledOnce();
  pinpoint.destroy();
});
