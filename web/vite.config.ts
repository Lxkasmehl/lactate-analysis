import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the API runs on :8010 (uvicorn); Vite proxies /api to it.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:8010" } },
  build: { outDir: "dist", chunkSizeWarningLimit: 5000 },
  test: { environment: "node" },
});
