// @ts-check
/**
 * Runs after `private-temporary-setup.ts` as an rstest setupFile, and keeps each test file, and each Node process it starts, off the network. A test that stubs `fetch` itself still wins: it replaces `globalThis.fetch` after this, and a stub preloaded through `NODE_OPTIONS` comes after this preload, so it loads last.
 */
import "./offline-fetch-preload.ts";

process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, `--import=${new URL("./offline-fetch-preload.ts", import.meta.url).href}`].filter(Boolean).join(" ");
