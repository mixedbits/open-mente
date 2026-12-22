import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { APP_CSP } from "../../packages/gateway/src/net/csp.ts";

/**
 * The built pages carry the app's Content-Security-Policy as a meta tag too (D151), as the gateway sends it as a
 * header. Only in the build: the dev server's own scripts (React's refresh, its socket) need more.
 */
function contentSecurityPolicy(): Plugin {
  return {
    name: "openmente-csp",
    apply: "build",
    transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: APP_CSP }, injectTo: "head-prepend" }],
  };
}

/**
 * In dev, the page is opened with the launch's token in its address (D152), as the desktop app opens it: `pnpm dev`
 * makes one and gives it to the gateway and to this server (OPENMENTE_TOKEN), which prints the address to open.
 */
function addressWithToken(): Plugin {
  return {
    name: "openmente-token",
    apply: "serve",
    configureServer(server) {
      const token = process.env.OPENMENTE_TOKEN;
      server.httpServer?.once("listening", () => {
        const tokenHere = token ?? "<the token the gateway printed>";
        server.config.logger.info(`  ➜  Open the app at http://localhost:5173/#t=${tokenHere}`);
      });
    },
  };
}

// In dev, the gateway runs separately on 18790 (`pnpm dev` at the repo root starts both).
export default defineConfig({
  plugins: [react(), contentSecurityPolicy(), addressWithToken()],
  // Two pages: the app, and the page a phone opens to answer a lesson's questions (served to the phone by the gateway).
  build: { rollupOptions: { input: { main: "index.html", phone: "phone.html" } } },
  server: {
    port: 5173,
    strictPort: true,
    // The page's own host is sent on: the gateway refuses a request whose origin isn't the host it was made to.
    proxy: Object.fromEntries(["/api", "/interactive"].map((path) => [path, { target: "http://127.0.0.1:18790", changeOrigin: false }])),
  },
});
