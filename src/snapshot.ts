const FETCH_TIMEOUT_MS = 3000;
const DECODE_TIMEOUT_MS = 5000;

/**
 * A picture of the viewport drawn from a copy of the DOM and the page's own stylesheets, so the
 * browser computes the styles once, instead of the page inlining them element by element. Throws
 * where the copy would lose content: an unreadable stylesheet, a shadow root or a readable frame.
 */
export async function snapshotViewport(
  exclude: Element,
  background: string,
  captureCanvas: (canvas: HTMLCanvasElement) => string,
): Promise<HTMLCanvasElement> {
  const root = document.documentElement;
  const copy = root.cloneNode(true) as HTMLElement;
  const originals = [root, ...root.querySelectorAll("*")];
  const copies = [copy, ...copy.querySelectorAll<HTMLElement>("*")];
  const images: Promise<void>[] = [];
  const dataUrls = new Map<string, Promise<string>>();
  const inline = (url: string): Promise<string> => {
    const known = dataUrls.get(url) ?? fetchAsDataUrl(url);
    dataUrls.set(url, known);
    return known;
  };
  const css = await readStyles(inline);

  for (const [i, el] of originals.entries()) {
    const twin = copies[i];
    if (!twin) continue;
    if (el === exclude || el.matches("script, noscript, style, link, source")) {
      twin.remove();
      continue;
    }
    // The picture rounds line heights unlike the screen, which adds up over a long page.
    if (el !== root && el instanceof HTMLElement && el.offsetHeight) {
      twin.style.height = `${el.getBoundingClientRect().height}px`;
      twin.style.boxSizing = "border-box";
    }
    if (el.shadowRoot) throw new Error("the page has a shadow root");
    if (el instanceof HTMLIFrameElement && el.offsetHeight && el.contentDocument)
      throw new Error("the page shows a frame it could copy");
    if (el.scrollTop || el.scrollLeft) {
      if (el !== root && el !== document.body) shiftChildren(twin, el.scrollLeft, el.scrollTop);
    }
    if (el instanceof HTMLImageElement) {
      twin.removeAttribute("srcset");
      twin.removeAttribute("loading");
      images.push(inline(el.currentSrc || el.src).then((url) => twin.setAttribute("src", url)));
    } else if (el instanceof HTMLCanvasElement) {
      const picture = document.createElement("img");
      for (const { name, value } of el.attributes) picture.setAttribute(name, value);
      picture.src = captureCanvas(el);
      picture.style.width = `${el.offsetWidth}px`;
      picture.style.height = `${el.offsetHeight}px`;
      twin.replaceWith(picture);
    } else if (el instanceof HTMLInputElement) {
      twin.setAttribute("value", el.type === "file" ? "" : el.value);
      twin.toggleAttribute("checked", el.checked);
    } else if (el instanceof HTMLTextAreaElement) {
      twin.textContent = el.value;
    } else if (el instanceof HTMLOptionElement) {
      twin.toggleAttribute("selected", el.selected);
    }
  }
  await Promise.all(images);

  const style = document.createElement("style");
  style.textContent = css;
  (copy.querySelector("head") ?? copy).append(style);
  copy.style.translate = `${-window.scrollX}px ${-window.scrollY}px`;

  const width = window.innerWidth;
  const height = window.innerHeight;
  const scale = window.devicePixelRatio || 1;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<foreignObject width="${root.clientWidth}" height="${height}">` +
    new XMLSerializer().serializeToString(copy) +
    "</foreignObject></svg>";
  const picture = new Image();
  picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/\p{Surrogate}/gu, "?"))}`;
  await rejectAfter(DECODE_TIMEOUT_MS, picture.decode());

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2d context");
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function rejectAfter<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** A scrolled box is drawn from its top, so its content moves up by what was scrolled. */
function shiftChildren(box: Element, left: number, top: number): void {
  for (const child of box.children)
    if (child instanceof HTMLElement) child.style.translate = `${-left}px ${-top}px`;
}

async function readStyles(inline: (url: string) => Promise<string>): Promise<string> {
  const sheets = [...document.styleSheets, ...(document.adoptedStyleSheets ?? [])];
  const texts = await Promise.all(sheets.map((sheet) => readSheet(sheet, inline)));
  // Inside the picture :root is the <svg>; :is() keeps the specificity of a pseudo-class.
  return texts.join("\n").replace(/:root\b/g, ":is(html, .pinpoint-root)");
}

async function readSheet(
  sheet: CSSStyleSheet,
  inline: (url: string) => Promise<string>,
): Promise<string> {
  if (sheet.disabled) return "";
  const rules = await Promise.all(
    [...sheet.cssRules].map((rule) =>
      "styleSheet" in rule && rule.styleSheet
        ? readSheet(rule.styleSheet as CSSStyleSheet, inline)
        : inlineUrls(rule.cssText, sheet.href ?? document.baseURI, inline),
    ),
  );
  const media = sheet.media?.mediaText;
  return media ? `@media ${media} {\n${rules.join("\n")}\n}` : rules.join("\n");
}

/** A picture loads nothing from outside, so fonts and backgrounds travel inside the CSS. */
async function inlineUrls(
  css: string,
  base: string,
  inline: (url: string) => Promise<string>,
): Promise<string> {
  const parts = css.split(/url\("((?!data:|#)(?:[^"\\]|\\.)*)"\)/);
  const inlined = await Promise.all(
    parts.map(async (part, i) =>
      i % 2 ? `url("${await inline(new URL(part, base).href)}")` : part,
    ),
  );
  return inlined.join("");
}

/** An address that cannot be read leaves its picture blank, as in the page's own broken image. */
async function fetchAsDataUrl(url: string): Promise<string> {
  if (!url || url.startsWith("data:")) return url;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok) return "data:,";
    const blob = await response.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } catch {
    return "data:,";
  }
}
