// @ts-check
/**
 * This file's work happens on import, so it stays apart from `offline-fetch.ts`, which `offline-fetch.test.ts` imports.
 */
import { offlineFetch } from "./offline-fetch.ts";

Object.assign(globalThis, { fetch: offlineFetch(globalThis.fetch) });
