import { describe, expect, it } from "vitest";
import { matchesHotkey, parseHotkey } from "../src/hotkey.ts";

const ev = (
  code: string,
  mods: Partial<Record<"shiftKey" | "ctrlKey" | "altKey" | "metaKey", boolean>> = {},
) => ({
  code,
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});

describe("hotkey", () => {
  it("matches the physical key with exactly these modifiers", () => {
    const k = parseHotkey("Shift+Backquote");
    expect(matchesHotkey(ev("Backquote", { shiftKey: true }), k)).toBe(true);
    expect(matchesHotkey(ev("Backquote"), k)).toBe(false);
    expect(matchesHotkey(ev("Backquote", { shiftKey: true, metaKey: true }), k)).toBe(false);
    expect(
      matchesHotkey(ev("KeyF", { ctrlKey: true, altKey: true }), parseHotkey("Ctrl+Alt+KeyF")),
    ).toBe(true);
  });
});
