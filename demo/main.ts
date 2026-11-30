import { createPinpoint, httpTransport } from "../src/index.ts";

const c2d = document.getElementById("c2d") as HTMLCanvasElement;
const cgl = document.getElementById("cgl") as HTMLCanvasElement;
let paused = false;
let t = 0;

function sizeCanvas(c: HTMLCanvasElement): void {
  c.width = Math.round(c.clientWidth * devicePixelRatio);
  c.height = Math.round(c.clientHeight * devicePixelRatio);
}
sizeCanvas(c2d);
sizeCanvas(cgl);
// No preserveDrawingBuffer: read back outside the frame it is drawn in, it is blank.
const gl = cgl.getContext("webgl", { preserveDrawingBuffer: false }) as WebGLRenderingContext;

function draw(): void {
  const ctx = c2d.getContext("2d") as CanvasRenderingContext2D;
  ctx.fillStyle = "#1d1f27";
  ctx.fillRect(0, 0, c2d.width, c2d.height);
  ctx.fillStyle = "#33d17a";
  const x = ((Math.sin(t / 40) + 1) / 2) * (c2d.width - 60);
  ctx.beginPath();
  ctx.arc(x + 30, c2d.height / 2, 30, 0, Math.PI * 2);
  ctx.fill();
  gl.clearColor(0.2, 0.3 + 0.2 * Math.sin(t / 50), 0.9, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
}

function loop(): void {
  if (!paused) t++;
  draw();
  requestAnimationFrame(loop);
}
loop();

const pinpoint = createPinpoint({
  button: true,
  capture: new URLSearchParams(location.search).get("capture") === "dom" ? "dom" : "auto",
  transport: httpTransport({ url: "/__pinpoint" }),
  host: {
    onOpen: () => {
      paused = true;
    },
    onClose: () => {
      paused = false;
    },
    describeRegion: (shape) => ({
      demo: true,
      bboxArea: Math.round(shape.bbox.width * shape.bbox.height),
    }),
    context: () => ({ app: "demo", frame: t }),
    attachments: async () => [
      { name: "state.json", mime: "application/json", data: JSON.stringify({ t }) },
    ],
    captureCanvas: (canvas) => {
      if (canvas !== cgl) return null;
      draw();
      const copy = document.createElement("canvas");
      copy.width = cgl.width;
      copy.height = cgl.height;
      copy.getContext("2d")?.drawImage(cgl, 0, 0);
      return copy;
    },
  },
});

document.getElementById("open")?.addEventListener("click", () => void pinpoint.open());
Object.assign(window, { pinpoint });
