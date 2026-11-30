export interface Hotkey {
  code: string;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
}

/** "Shift+Backquote", "Ctrl+Alt+KeyP": modifiers, then a KeyboardEvent.code (layout-independent). */
export function parseHotkey(spec: string): Hotkey {
  const parts = spec.split("+").map((p) => p.trim());
  const code = parts.pop();
  if (!code) throw new Error(`pinpoint: bad hotkey "${spec}"`);
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  return {
    code,
    shift: mods.has("shift"),
    ctrl: mods.has("ctrl") || mods.has("control"),
    alt: mods.has("alt") || mods.has("option"),
    meta: mods.has("meta") || mods.has("cmd"),
  };
}

export function matchesHotkey(
  e: Pick<KeyboardEvent, "code" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey">,
  key: Hotkey,
): boolean {
  return (
    e.code === key.code &&
    e.shiftKey === key.shift &&
    e.ctrlKey === key.ctrl &&
    e.altKey === key.alt &&
    e.metaKey === key.meta
  );
}

export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  );
}
