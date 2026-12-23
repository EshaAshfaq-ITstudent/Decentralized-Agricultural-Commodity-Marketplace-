import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [tailwindcss()],
  server: {
    strictPort: true,
    proxy: { "/quality-api": { target: "http://127.0.0.1:8000", rewrite: (path) => path.replace(/^\/quality-api/, "") } },
  },
});
