// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { readKeyFromUrl } from "../src/gate.ts";

describe("readKeyFromUrl", () => {
  beforeEach(() => localStorage.clear());

  it("remembers the key, strips it from the address bar, and forgets it on off", () => {
    window.history.replaceState(null, "", "/play?seed=4&pinpoint=k123");
    expect(readKeyFromUrl()).toBe("k123");
    expect(window.location.search).toBe("?seed=4");
    expect(readKeyFromUrl()).toBe("k123");
    window.history.replaceState(null, "", "/play?pinpoint=off");
    expect(readKeyFromUrl()).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("is off with no key", () => {
    window.history.replaceState(null, "", "/");
    expect(readKeyFromUrl()).toBeNull();
  });
});
