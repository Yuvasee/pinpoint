import { defineConfig } from "vite";

// One file for a plain <script> tag: IIFE cannot split chunks, so modern-screenshot is bundled in.
export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: false,
    minify: true,
    lib: {
      entry: "src/index.ts",
      name: "Pinpoint",
      formats: ["iife"],
      fileName: () => "pinpoint.iife.js",
    },
  },
});
