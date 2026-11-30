import { defineConfig } from "vite";
import { pinpoint } from "../src/vite.ts";

export default defineConfig({
  plugins: [pinpoint({ dir: new URL("../.pinpoint/reports", import.meta.url).pathname })],
  server: { port: Number(process.env.PORT ?? 4189), strictPort: true },
});
