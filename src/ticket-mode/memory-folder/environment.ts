/**
 * The variables that give a session its memory folder (HEY-487): the folder, the `TMPDIR` whose small folders go to it, and the preload in `NODE_OPTIONS`.
 */
import { join } from "node:path";

import type { MemorySessionGiven } from "./environment.types.ts";

/** The session's memory folder. */
export const MEMORY_FOLDER_ENV = "ATOMAUT_MEMORY_FOLDER";

/** The session's own `TMPDIR`: only a folder made directly in it is moved. */
export const SESSION_TMPDIR_ENV = "ATOMAUT_SESSION_TMPDIR";

/** Where Node reads options from, the preload's among them. */
export const NODE_OPTIONS_ENV = "NODE_OPTIONS";

/** A path `NODE_OPTIONS` reads only inside double quotes, where a backslash escapes. */
const NEEDS_QUOTES = /[\s"\\]/;

/**
 * The environment of a session's memory folder `name` in `place`, with the preload appended to the `NODE_OPTIONS` the session already had. PURE.
 * @param session the place, the folder's name, the session's `TMPDIR` and its `NODE_OPTIONS`
 * @param session.place the memory folders' place
 * @param session.name the folder's name
 * @param session.temporaryDirectory the session's `TMPDIR`
 * @param session.nodeOptions the `NODE_OPTIONS` the session had
 */
export function memoryEnvironment({ place, name, temporaryDirectory, nodeOptions }: MemorySessionGiven): Record<string, string> {
  return {
    [MEMORY_FOLDER_ENV]: join(place.base, name),
    [SESSION_TMPDIR_ENV]: temporaryDirectory,
    [NODE_OPTIONS_ENV]: withPreload(nodeOptions, place.preload),
  };
}

/** `options` with a `--require` of `preload` at its end, unless it has one. PURE. */
function withPreload(options: string | undefined, preload: string): string {
  const required = `--require=${NEEDS_QUOTES.test(preload) ? `"${preload.replaceAll(/["\\]/g, String.raw`\$&`)}"` : preload}`;
  if (options === undefined || options === "") return required;
  return options.includes(required) ? options : `${options} ${required}`;
}
