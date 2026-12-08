import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development the API runs separately; `npm run dev` passes /api through to it.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { "/api": process.env.LODESTAR_API ?? "http://localhost:3075" } },
  build: { outDir: "dist" },
});
