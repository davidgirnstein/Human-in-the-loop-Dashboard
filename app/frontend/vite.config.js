import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Vite Config: in Docker auf alle Interfaces binden.
export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
