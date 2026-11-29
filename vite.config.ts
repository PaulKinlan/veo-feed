import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: process.env.VITEST ? [react()] : [react(), cloudflare()],
  build: {
    target: "es2022",
    sourcemap: false,
  },
});
