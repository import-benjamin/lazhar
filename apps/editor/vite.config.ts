import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import solidPlugin from "@solidjs/vite-plugin";

export default defineConfig({
  base: "./",
  build: {
    target: "esnext",
    // the pixi chunk is intentionally large (a graphics engine, 178 kB gzip)
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // pixi.js (~500 kB) is stable between releases: its own chunk means
            // app-code changes don't invalidate it in the browser cache
            { name: "pixi", test: /[\\/]node_modules[\\/]pixi\.js[\\/]/ },
          ],
        },
      },
    },
  },
  server: { port: 5173 },
  plugins: [tailwindcss(), solidPlugin()],
});
