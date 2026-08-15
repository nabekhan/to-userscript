import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: "web",
  base: "./",
  server: {
    fs: {
      allow: [projectRoot],
    },
  },
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
    target: ["safari16.4", "chrome111", "firefox114"],
  },
});
