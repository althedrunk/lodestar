import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Settings' text size: every font size written in px in the stylesheets follows --text-scale
// (see styles.css), but never goes below 11px. Doing it here means new styles follow it too,
// without anyone having to remember.
const scaled = (size: string) => `max(11px, ${size} * var(--text-scale))`;
const textSize = {
  postcssPlugin: "lodestar-text-size",
  Declaration(decl: { prop: string; value: string }) {
    if (!/\dpx/.test(decl.value) || decl.value.includes("--text-scale")) return;
    if (decl.prop === "font-size") decl.value = scaled(decl.value);
    if (decl.prop === "font") decl.value = decl.value.replace(/[\d.]+px/, scaled);
  },
};

// In development the API runs separately; `npm run dev` passes /api through to it.
export default defineConfig({
  plugins: [react()],
  css: { postcss: { plugins: [textSize] } },
  server: { proxy: { "/api": process.env.LODESTAR_API ?? "http://localhost:3075" } },
  build: { outDir: "dist" },
});
