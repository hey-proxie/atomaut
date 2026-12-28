import { fileURLToPath } from "node:url";

import react from "@astrojs/react";
import type { AstroIntegration } from "astro";
import { defineConfig } from "astro/config";

import { instanceProxy, runRemoteInfo } from "./dev/instance-proxy.ts";
import { BASE } from "./src/shell/routes.ts";

const CHECKOUT = fileURLToPath(new URL("../", import.meta.url));

/**
 * The dev server only: `/api/*` goes to this machine's instance, with its key, so a page can be built against live data. A build has no server and no proxy.
 */
const instanceApi: AstroIntegration = {
  name: "instance-api",
  hooks: {
    "astro:server:setup": ({ server }) => {
      const proxy = instanceProxy(runRemoteInfo(CHECKOUT));
      server.middlewares.use(proxy.handle);
      proxy.warm();
    },
  },
};

/**
 * The output is static with no adapter: the instance's own server (`ui-server.ts`) is the only server, and it serves `dist/` at `/`.
 * Its content security policy (`PAGE_CSP` in `ui-server.ts`) allows `style-src` only as `'unsafe-inline'`, which blocks a linked stylesheet, so every page carries its styles inline, and the fonts they name are the page's own files, which `default-src 'self'` allows.
 * Vite would put a font under 4kB into the stylesheet as a `data:` address, which that policy refuses for a font (`font-src` falls back to `default-src 'self'`), so no asset is inlined.
 */
export default defineConfig({
  output: "static",
  base: BASE || "/",
  build: { inlineStylesheets: "always" },
  vite: { build: { assetsInlineLimit: 0 } },
  integrations: [react(), instanceApi],
});
