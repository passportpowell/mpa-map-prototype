import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: { rollupOptions: { input: { map: resolve(import.meta.dirname, "index.html"), staff: resolve(import.meta.dirname, "staff.html") } } },
});
