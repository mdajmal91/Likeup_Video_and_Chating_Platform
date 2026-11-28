import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],

  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,

    proxy: Object.fromEntries(["/api", "/uploads", "/socket.io"].map((route) => [route, {
      target: "http://127.0.0.1:5001",
      changeOrigin: true,
      ...(route === "/socket.io" ? { ws: true } : {}),
      configure(proxy) {
        proxy.on("error", (_error, _request, response) => {
          if (!response || response.headersSent) return;
          response.writeHead(503, { "Content-Type": "application/json" });
          response.end(JSON.stringify({
            success: false,
            message: "LikeUp backend is not reachable at 127.0.0.1:5001. Start it with `npm run dev:backend` from the likeup folder, or run the full app with `npm run dev` from the workspace root.",
          }));
        });
      },
    }])),
  },
});
