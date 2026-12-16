# pinpoint

Visual feedback from a person to a coding agent. In a running web app the person presses a hotkey
(or a small floating button). The app pauses, they circle one or more areas freehand, type a note
and send. The agent gets a folder with:

- `screenshot.webp`: the frame with the circles drawn on it;
- `shape-N.webp`: a crop around each circle;
- `report.json`: the note, page metadata, each circle's polygon, the DOM elements under it, and
  whatever the host app adds (its own data about the circled region, app context, attachments);
- `note.md`: the same, short, for a human or an agent to read first;
- the host's attachments (e.g. a save file or a state dump).

Plain TypeScript, no framework, the UI in a Shadow DOM. Runtime dependencies: `perfect-freehand`
(the strokes) and `modern-screenshot` (the fallback capture, loaded only when needed).

Where a report goes is up to you: your own HTTP endpoint, a folder on disk through the Vite dev
server, or Cloudflare D1, from which a CLI pulls reports into folders.

## Install

```sh
npm i @yuvasee/pinpoint
```

To install an unreleased commit, use GitHub: `github:Yuvasee/pinpoint#<sha>`. The package then builds
itself on install (`prepare`). pnpm runs that build only when the package is listed in
`onlyBuiltDependencies` in `pnpm-workspace.yaml`:

```yaml
onlyBuiltDependencies:
  - "@yuvasee/pinpoint"
```

## Quick start: your own endpoint

```ts
import { createPinpoint, httpTransport } from "@yuvasee/pinpoint";

const pinpoint = createPinpoint({
  transport: httpTransport({ url: "https://api.example.com/feedback", key: "…" }),
});
```

That is all the browser side needs: press `Shift+Backquote` (Shift and the key left of `1` on a US
layout), circle, type, send. The request is `POST` `multipart/form-data` with:

- a `report` field: the report JSON (see [Report format](#report-format-version-1));
- one `file` field per image or attachment, each with its file name and MIME type;
- the key, if given, in the `X-Pinpoint-Key` header (`key` may be a function, read at send time).

Any non-2xx answer is shown to the person as "Not sent:" with the status and the first 200
characters of the body; the note stays, so they can try again. A minimal receiver with the Fetch
API (Bun, Deno, Hono, Workers, Node 18+ with an adapter):

```ts
async function receive(request: Request): Promise<Response> {
  if (request.headers.get("X-Pinpoint-Key") !== process.env.PINPOINT_KEY)
    return new Response("unauthorized", { status: 401 });
  const form = await request.formData();
  const report = JSON.parse(String(form.get("report")));
  for (const file of form.getAll("file") as File[]) {
    // file.name is e.g. "screenshot.webp"; check it before writing it anywhere
  }
  return new Response(null, { status: 204 });
}
```

The file names come from the client. Check them before they touch a disk or a database, as the
built-in receivers do: only letters, digits, `.`, `_` and `-`, starting with a letter or digit, at
most 100 characters, no `..`, no duplicates, not `report.json` or `note.md`.

### Without a bundler: a plain script tag

The build also writes `dist/pinpoint.iife.js` (about 50 KB, 19 KB gzipped): one minified file that
puts the whole browser API on a global `Pinpoint`. `modern-screenshot` is bundled into it, not
loaded lazily, since a single file cannot load a chunk of its own.

```html
<script src="/static/pinpoint.iife.js"></script>
<script>
  Pinpoint.createPinpoint({ transport: Pinpoint.httpTransport({ url: "/feedback" }) });
</script>
```

### All options

```ts
import { createPinpoint, httpTransport, readKeyFromUrl } from "@yuvasee/pinpoint";

const key = import.meta.env.DEV ? null : readKeyFromUrl(); // ?pinpoint=<key>, remembered
const pinpoint = createPinpoint({
  enabled: import.meta.env.DEV || key !== null, // off: no hotkey, no button, open() does nothing
  hotkey: "Shift+Backquote", // the default; null for none
  button: false, // a small floating button, bottom-left
  capture: "auto", // "dom" never asks for tab capture, see Screenshots
  quality: 0.85, // WebP/JPEG quality
  transport: httpTransport({ url: import.meta.env.DEV ? "/__pinpoint" : "/pinpoint", key }),
  host: {
    onOpen: () => pause(), // before the frame is taken
    onClose: () => resume(),
    describeRegion: ({ polygon, bbox }) => ({
      /* your app's data inside the shape; CSS px in */
    }),
    context: () => ({ version, route, userId }),
    attachments: async () => [{ name: "state.json", mime: "application/json", data: blob }],
    captureCanvas: (canvas) => renderer.extract(canvas), // for WebGL canvases, see Screenshots
  },
  strings: { send: "Submit" /* … see DEFAULT_STRINGS */ },
});

pinpoint.open(); // also: cancel(), setEnabled(on), destroy(), isOpen
```

Every host hook is optional. A hook that throws does not lose the note: its error goes into the
report (`region`/`context` become `{ error }`, a failed `attachments()` is listed in `errors`).

`readKeyFromUrl()` lets you hand a tester a link instead of shipping the key in your bundle: it
reads `?pinpoint=<key>`, stores it in `localStorage`, and removes it from the address bar, so the
key ends up in neither screenshots nor shared links. `?pinpoint=off` forgets it. To check for the
key without loading the widget (and its dependencies), import it from `@yuvasee/pinpoint/gate` and load
`@yuvasee/pinpoint` lazily only when a key is present. Reports never contain the key: the `pinpoint`
parameter (or `keyParam`) is stripped from `page.url`.

## Hotkey and keys

The hotkey is modifiers plus a
[`KeyboardEvent.code`](https://developer.mozilla.org/en-US/docs/Web/API/UI_Events/Keyboard_event_code_values),
so it is layout-independent: `"Shift+Backquote"` (the default), `"Ctrl+Alt+KeyP"`,
`"Meta+Shift+KeyF"`. Modifiers must match exactly, and the hotkey is ignored while focus is in an
input, a textarea, a select or a contenteditable element.

While the widget is open: `Esc` cancels, `Cmd/Ctrl+Enter` sends, `Cmd/Ctrl+Z` undoes the last
circle (outside the note field). Keyboard and pointer events do not reach the page.

## Selected text

If the person has text selected on the page when pinpoint opens (hotkey, button or `open()`), it
opens with one box already drawn around the whole selection (one box, not one per line), padded by
4 px and clipped to the viewport. The box is shape 1, with its crop and DOM elements like any
circle; they can add circles, undo the box, type the note and send. The report gets a `selection`
field:

- `text`: the selected text, at most 2,000 characters (`truncated` says whether it was cut);
- `heading`: the text of the nearest `h1`–`h6` at or before the start of the selection, or `null`;
- `selector`: a short CSS path of the element holding the whole selection;
- `shape`: index in `shapes` of the box (`0`), or `null` if it was undone or the selection is
  scrolled out of view (the text is still sent).

Without a selection nothing changes, and the report has no `selection` field.

## Screenshots: tab capture vs DOM snapshot

The widget is never in the frame. Tab capture is taken before the widget draws. The DOM snapshot
takes seconds on a large page, so the widget opens first and the snapshot is taken at send, without
the widget; the wheel cannot scroll the page meanwhile. Two ways, in this order:

1. **Tab capture** (`getDisplayMedia`, asking for the current tab). Used when `capture` is `"auto"`
   (the default), the browser has `navigator.mediaDevices.getDisplayMedia`, and the person has not
   refused it on this page. It is a real picture of what they see, WebGL and video included. The
   browser asks once; the stream is kept for the page's life (stopped on `pagehide`), so later opens
   do not ask again. Chromium-based browsers offer "this tab" directly (`preferCurrentTab`); others
   show their usual screen picker, and the person should pick this tab or window.
2. **DOM snapshot**: a re-render of the viewport from the DOM. Used when the person refuses tab
   capture (remembered until reload), when the browser has no `getDisplayMedia` (most mobile
   browsers), when tab capture fails for any other reason, or always with `capture: "dom"`. The DOM
   is copied with the page's own stylesheets and each element's height, so a long page takes about
   a second. A page with a shadow root, a readable frame or a stylesheet the script may not read goes
   through `modern-screenshot` instead, which inlines every style and is many times slower. A WebGL
   canvas without `preserveDrawingBuffer` reads back blank, so each `<canvas>` is replaced by what
   `host.captureCanvas(canvas)` returns, if given.

`report.screenshot.method` says which one was used (`"display-media"` or `"dom"`); `screenshot` is
`null` if both failed, and the report is still sent.

Circle coordinates are stored in CSS pixels and mapped into the image by the frame's real size
(`image.width / innerWidth`), not by `devicePixelRatio`, so they line up on HiDPI screens and on a
downscaled capture. Images are WebP, or JPEG where the browser cannot encode WebP (Safari).

## Report format (version 1)

```jsonc
{
  "version": 1,
  "id": "uuid",
  "createdAt": "2026-11-27T14:30:05.123Z",
  "note": "the text typed",
  "page": { "url": "…(the key parameter stripped)", "title": "…", "viewport": { "width": 1280, "height": 800 }, "dpr": 2, "userAgent": "…" },
  "screenshot": { "file": "screenshot.webp", "width": 2560, "height": 1600, "method": "display-media" | "dom" } | null,
  "shapes": [{
    "polygon": [[x, y], …],            // CSS px, 0.1 px precision
    "bbox": { "x", "y", "width", "height" },
    "crop": "shape-1.webp" | null,
    "dom": [{ "selector": "#app > section.panel > button.primary", "tag", "id", "classes", "data": { "action": "save" }, "text": "≤120 chars", "rect": {…}, "hits": 12 }],
    "region": /* host.describeRegion result */
  }],
  "selection": { "text": "≤2,000 chars", "truncated": false, "heading": "Install" | null, "selector": "#setup > p.lead", "shape": 0 | null }, // only when text was selected
  "context": /* host.context result */,
  "attachments": ["state.json"],
  "errors": []
}
```

`dom` lists the most specific elements hit on a grid inside the shape (an element is dropped when
one of its descendants was also hit), most-hit first, at most 20; the widget is never listed.
`data` holds the element's `data-*` attributes. The types are exported as `PinpointReport` and
friends. Within a version, fields are only added, and an added field is optional (`selection`), so
a reader of version 1 still reads every version 1 report; a field changed or removed means a new
version.

A folder written by the Vite plugin or `pinpoint pull` is named
`<YYYYMMDD-HHMMSS>-<slug-of-note>` (e.g. `20261127-143005-the-save-button-is-cut-off`) and holds
`report.json`, `note.md`, the images and the attachments.

## Vite dev server: `@yuvasee/pinpoint/vite`

```ts
// vite.config.ts
import { pinpoint } from "@yuvasee/pinpoint/vite";
export default defineConfig({ plugins: [pinpoint({ dir: "./feedback" })] });
```

```ts
// in the app
createPinpoint({ transport: httpTransport({ url: "/__pinpoint" }) });
```

`POST /__pinpoint` writes each report into a folder under `dir` (relative to the dev server's
cwd). Options: `route` (default `/__pinpoint`), `maxBytes` (default 25 MB), `onReport(path)`
(called with each new folder, e.g. to notify an agent). Dev server only, no key check: anyone who
can reach the dev server can post.

## Cloudflare Pages Functions + D1: `@yuvasee/pinpoint/cloudflare`

For a deployed app, reports go into a D1 database and a CLI pulls them into folders.

```ts
// functions/pinpoint.ts
import { createPinpointHandler } from "@yuvasee/pinpoint/cloudflare";
export const onRequestPost = createPinpointHandler({
  binding: "DB", // env name of the D1 binding (default)
  keyEnv: "PINPOINT_KEY", // env name of the secret the widget's key must match (default)
  maxBytes: 10 * 1024 * 1024, // default
});
```

Setup:

1. Apply the schema: `wrangler d1 execute <db> --remote --file node_modules/@yuvasee/pinpoint/migrations/0001_pinpoint.sql`
   (also exported as `@yuvasee/pinpoint/migrations/0001_pinpoint.sql`).
2. Set the key: `wrangler pages secret put PINPOINT_KEY`.
3. In the app: `httpTransport({ url: "/pinpoint", key: readKeyFromUrl() })`, and open the site
   once with `?pinpoint=<key>`.

The handler answers 401 for a missing or wrong key, 413 over `maxBytes`, 400 for a malformed body,
503 when the key or binding is not configured. Files go into `pinpoint_files` in chunks of
1,000,000 bytes (D1 caps a row at 2 MB). The request's `Origin` is stored; the IP is not.

### CLI: `pinpoint pull`

Install the package first: outside a project that has it, `npx pinpoint` runs an unrelated npm package.

```sh
npx pinpoint pull --db <d1-name> --out ./feedback                  # one shot
npx pinpoint pull --db <d1-name> --out ./feedback --watch 60 \
  --on-new 'echo "new report in {dir}"'                            # poll, run a command per report
```

Reads unfetched reports through `wrangler d1 execute --remote --json` (so wrangler must be
installed and logged in), writes the same folder layout as the Vite plugin, then sets
`fetched_at`. In `--on-new`, `{dir}` and `$PINPOINT_DIR` are the new folder. Flags: `--account-id`,
`--wrangler "pnpm exec wrangler"`, `--local` (the local D1 of `wrangler pages dev`),
`--config pinpoint.config.json` (keys `db`, `accountId`, `out`, `watch`, `onNew`, `wrangler`,
`purge`).

`--purge` keeps D1 small: for each report pulled in this run, once `report.json` is on disk and
every file there has the size D1 holds for it, the report's `pinpoint_files` rows are deleted and
its `report_json` becomes `{}`. The report row stays, with its `note`, `created_at` and
`fetched_at`. If any size differs, nothing is deleted for that report and a warning names the
file. Reports pulled before without `--purge` keep their data; to purge one, set its `fetched_at`
back to `NULL` and pull again with `--purge` (it is written to a new folder).

## Limits

- The widget does not follow a window resize while open.
- The DOM snapshot cannot draw cross-origin iframes, or images served without CORS headers.
- Tab capture outside Chromium goes through the browser's general screen picker; if the person
  picks another window or screen, that is what the screenshot shows.
- The Cloudflare handler expects same-origin posts; there is no CORS handling. `httpTransport` to
  another origin needs CORS (including the `X-Pinpoint-Key` header) on your endpoint.
- The key is a shared secret checked by your endpoint, not user authentication. Anyone with it can
  post reports.
- The Vite plugin has no key check and runs only on the dev server.

## Develop

```sh
pnpm install
pnpm test                          # unit tests (vitest, happy-dom)
pnpm demo                          # demo page on :4189, reports into .pinpoint/reports
node tools/e2e-demo.ts <out-dir>   # headless Chrome check of the whole flow (CDP port 9460)
pnpm build                         # dist/ with types, plus dist/pinpoint.iife.js
```

## License

MIT, see [LICENSE](LICENSE).
