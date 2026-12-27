// @ts-check
/**
 * A leaf: it imports only `node:fs`, so any caller can take it.
 */

/** Where the reading comes from, and the name every refusal quotes it under. */
export const MEMINFO_PATH = "/proc/meminfo";

/**
 * A run may name another file, which is what lets a test drive the wake ENTRY (a subprocess) without reading the host
 * it runs on. The host never sets it.
 */
export const MEMINFO_ENV = "A11Y_MEMINFO_PATH";
