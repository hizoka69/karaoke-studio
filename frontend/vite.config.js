import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",  // rutas relativas para Electron
  server: {
    port: 3000,
  },
});