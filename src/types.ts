export const REPORT_VERSION = 1;

/** [x, y] in CSS pixels of the viewport. */
export type Point = readonly [number, number];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Shape {
  polygon: Point[];
  bbox: Rect;
}

export interface DomElementInfo {
  selector: string;
  tag: string;
  id: string | null;
  classes: string[];
  data: Record<string, string>;
  text: string;
  rect: Rect;
  /** Grid samples inside the shape that hit this element. */
  hits: number;
}

export interface ReportShape extends Shape {
  /** File name of this shape's crop, or null when there is no screenshot. */
  crop: string | null;
  dom: DomElementInfo[];
  region: unknown;
}

export type CaptureMethod = "display-media" | "dom" | "none";

export interface PinpointReport {
  version: typeof REPORT_VERSION;
  id: string;
  createdAt: string;
  note: string;
  page: {
    url: string;
    title: string;
    viewport: { width: number; height: number };
    dpr: number;
    userAgent: string;
  };
  screenshot: { file: string; width: number; height: number; method: CaptureMethod } | null;
  shapes: ReportShape[];
  context: unknown;
  attachments: string[];
  /** Host hooks that failed while the report was put together; empty when all went well. */
  errors: string[];
}

export interface Attachment {
  name: string;
  mime: string;
  data: Blob | string;
}

/** Everything the app can tell pinpoint; every hook is optional. */
export interface PinpointHost {
  onOpen?(): void | Promise<void>;
  onClose?(): void;
  describeRegion?(shape: Shape): unknown;
  context?(): unknown;
  attachments?(): Promise<Attachment[]>;
  captureCanvas?(canvas: HTMLCanvasElement): HTMLCanvasElement | ImageBitmap | null;
}

export interface ReportFile {
  name: string;
  mime: string;
  data: Blob;
}

export interface Submission {
  report: PinpointReport;
  files: ReportFile[];
}

export type Transport = (submission: Submission) => Promise<void>;
