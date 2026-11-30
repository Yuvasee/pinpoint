import type { Transport } from "./types.ts";
import { encodeSubmission, KEY_HEADER } from "./wire.ts";

export interface HttpTransportOptions {
  url: string;
  /** Sent as X-Pinpoint-Key; a function is read at send time. */
  key?: string | null | (() => string | null);
}

export function httpTransport({ url, key }: HttpTransportOptions): Transport {
  return async (submission) => {
    const headers: Record<string, string> = {};
    const k = typeof key === "function" ? key() : key;
    if (k) headers[KEY_HEADER] = k;
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: encodeSubmission(submission),
    });
    if (!response.ok) {
      const text = (await response.text().catch(() => "")).slice(0, 200);
      throw new Error(`${response.status} ${response.statusText}${text ? `: ${text}` : ""}`);
    }
  };
}
