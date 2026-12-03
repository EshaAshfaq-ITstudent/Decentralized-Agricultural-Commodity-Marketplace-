import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [tailwindcss()],
  server: {
    strictPort: true,
    proxy: { "/member-api": { target: "http://127.0.0.1:3001", ws: true, rewrite: (path) => path.replace(/^\/member-api/, "") }, "/quality-api": { target: "http://127.0.0.1:8000", rewrite: (path) => path.replace(/^\/quality-api/, "") } },
  },
});
