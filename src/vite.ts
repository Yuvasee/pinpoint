import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import type { Plugin } from "vite";
import { writeReportFolder } from "./folder.ts";
import { decodeSubmission, parseForm, readCapped, WireError } from "./wire.ts";

export interface PinpointViteOptions {
  /** Where report folders go; relative to the Vite root's cwd. */
  dir: string;
  route?: string;
  maxBytes?: number;
  /** Called with each new folder's path, after it is written. */
  onReport?(path: string): void;
}

export const DEFAULT_ROUTE = "/__pinpoint";
export const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;

/** Dev server only: POST /__pinpoint writes the report into `dir`. */
export function pinpoint(options: PinpointViteOptions): Plugin {
  const route = options.route ?? DEFAULT_ROUTE;
  return {
    name: "pinpoint",
    apply: "serve",
    configureServer(server) {
      const handle = createPinpointMiddleware({
        ...options,
        onReport: (path) => {
          server.config.logger.info(`pinpoint: ${path}`, { timestamp: true });
          options.onReport?.(path);
        },
      });
      server.middlewares.use(route, (req, res, next) => {
        if (req.method !== "POST") return next();
        void handle(req, res);
      });
    },
  };
}

export function createPinpointMiddleware(
  options: PinpointViteOptions,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const dir = resolve(options.dir);
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  return async (req, res) => {
    const reply = (status: number, body: unknown): void => {
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(body));
    };
    try {
      if (Number(req.headers["content-length"] ?? 0) > maxBytes)
        return reply(413, { error: "too large" });
      const body = await readCapped(
        Readable.toWeb(req) as unknown as ReadableStream<Uint8Array>,
        maxBytes,
      );
      if (!body) return reply(413, { error: "too large" });
      const form = await parseForm(body, String(req.headers["content-type"] ?? ""));
      const { report, files } = await decodeSubmission(form);
      const path = await writeReportFolder(dir, report, files);
      options.onReport?.(path);
      reply(200, { ok: true, path });
    } catch (error) {
      if (error instanceof WireError) return reply(400, { error: error.message });
      console.error("pinpoint: could not save a report", error);
      reply(500, { error: "could not save" });
    }
  };
}
