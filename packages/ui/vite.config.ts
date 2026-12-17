import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import solidPlugin from "@solidjs/vite-plugin";

export default defineConfig({
  plugins: [tailwindcss(), solidPlugin()],
});
