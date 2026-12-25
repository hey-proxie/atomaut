#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { AuthorFlagOptions, CanaryState, ReadFile, WriteText } from "./author-flag.types.ts";

/**
 * The switch: the key of the canary state's flags. While it is on, a write whose App token cannot be minted is refused, not authored as the shared account that every session uses; reads still fall back to the account.
 * Core's `src/gh/gh-author-fallback.ts` uses the same name, and `wrapper.test.ts` holds the two to one.
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the packaging tests import the switch name from this script, so it stays exported
export const REFUSE_AUTHOR_FALLBACK_FLAG = "gh.refuseFallbackAuthor";

/**
 * The script: `node author-flag.ts <canary state file>` prints `on` or `off`, and exits 0 either way. An unreadable file is `off`, said on stderr.
 * It imports only `node:` modules, so the wrapper's one `node` start for the switch stays cheap.
 * @param options the arguments after the script's own path, and the readers and writers the script uses, each defaulting to the process's own
 * @param options.argv the arguments after the script's own path, the canary state file first
 * @param options.read reads the canary state file's text
 * @param options.out writes the switch's answer
 * @param options.writeError writes what is said about a file that cannot be read, or a missing argument
 */
function main({ argv = process.argv.slice(2), read = (path: string) => readFileSync(path, "utf8"), out = (text: string) => process.stdout.write(text), writeError = (text: string) => process.stderr.write(text) }: AuthorFlagOptions = {}): number {
  const [path] = argv;
  if (path === undefined) {
    writeError("usage: author-flag.ts <machinery-canary.json>\n");
    return 2;
  }
  const text = readCanary(path, read, writeError);
  out(`${authorFallbackRefusalOn(text) ? "on" : "off"}\n`);
  return 0;
}

/** The text `read` gives for `path`, or `null` when it cannot: a file that is absent is quiet, any other failure is said through `writeError`. */
function readCanary(path: string, read: ReadFile, writeError: WriteText): string | null {
  try {
    return read(path);
  } catch (error_) {
    if ((error_ as NodeJS.ErrnoException).code !== "ENOENT") writeError(`gh-author-fallback: ${path} could not be read (${String((error_ as Error).message).split("\n", 1)[0]}), so the switch is off\n`);
    return null;
  }
}

/**
 * Whether the switch is ON in a canary state's text. ABSENT, malformed or not an object is OFF, and so is a flag whose record says anything but `on: true`:
 * `machineryFlagOn`'s rule, read here without importing the module that holds it. An unreadable state is OFF, so the fallback stays today's behaviour instead of refusing every merge.
 * @param text the file's text, or `null` when it does not exist
 * @returns the state the wrapper acts on
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the packaging tests read the switch through this function, so it stays exported
export function authorFallbackRefusalOn(text: string | null): boolean {
  if (text === null || text.trim() === "") return false;
  return isFlagOnIn(text);
}

/** Whether the parsed `text` of a canary state holds the switch with `on: true`; text that does not parse is OFF. */
function isFlagOnIn(text: string): boolean {
  try {
    const parsed = JSON.parse(text) as CanaryState;
    return parsed?.flags?.[REFUSE_AUTHOR_FALLBACK_FLAG]?.on === true;
  } catch {
    return false;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main();
