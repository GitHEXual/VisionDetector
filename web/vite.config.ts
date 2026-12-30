import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_BASE || "/",
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8001",
      "/health": "http://127.0.0.1:8001",
      "/logout": "http://127.0.0.1:8001",
      "/cameras/api": "http://127.0.0.1:8001",
      "/archive/api": "http://127.0.0.1:8001",
      "/events/picture": "http://127.0.0.1:8001",
      "/events/store": "http://127.0.0.1:8001",
    },
  },
});
