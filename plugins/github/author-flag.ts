#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * The switch: the key of the canary state's flags. While it is on, a write whose App token cannot be minted is refused, not authored as the shared account that every session uses; reads still fall back to the account.
 * Core's `src/gh/gh-author-fallback.ts` uses the same name, and `wrapper.test.ts` holds the two to one.
 */
export const REFUSE_AUTHOR_FALLBACK_FLAG = "gh.refuseFallbackAuthor";

/**
 * The script: `node author-flag.ts <canary state file>` prints `on` or `off`, and exits 0 either way. An unreadable file is `off`, said on stderr.
 * It imports only `node:` modules, so the wrapper's one `node` start for the switch stays cheap.
 * @param argv the arguments after the script's own path, the canary state file first
 * @param options the readers and writers the script uses, each defaulting to the process's own
 * @param options.read reads the canary state file's text
 * @param options.out writes the switch's answer
 * @param options.err writes what is said about a file that cannot be read, or a missing argument
 */
export function main(argv: readonly string[] = process.argv.slice(2), { read = (path: string) => readFileSync(path, "utf8"), out = (text: string) => process.stdout.write(text), err = (text: string) => process.stderr.write(text) } = {}): number {
  const [path] = argv;
  if (path === undefined) {
    err("usage: author-flag.ts <machinery-canary.json>\n");
    return 2;
  }
  const text = readCanary(path, read, err);
  out(`${authorFallbackRefusalOn(text) ? "on" : "off"}\n`);
  return 0;
}

/** The text `read` gives for `path`, or `null` when it cannot: a file that is absent is quiet, any other failure is said through `err`. */
function readCanary(path: string, read: (path: string) => string, err: (text: string) => void): string | null {
  try {
    return read(path);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") err(`gh-author-fallback: ${path} could not be read (${String((cause as Error).message).split("\n")[0]}), so the switch is off\n`);
    return null;
  }
}

/**
 * Whether the switch is ON in a canary state's text. ABSENT, malformed or not an object is OFF, and so is a flag whose record says anything but `on: true`:
 * `machineryFlagOn`'s rule, read here without importing the module that holds it. An unreadable state is OFF, so the fallback stays today's behaviour instead of refusing every merge.
 * @param text the file's text, or `null` when it does not exist
 * @returns the state the wrapper acts on
 */
export function authorFallbackRefusalOn(text: string | null): boolean {
  if (text === null || text.trim() === "") return false;
  return flagOnIn(text);
}

/** Whether the parsed `text` of a canary state holds the switch with `on: true`; text that does not parse is OFF. */
function flagOnIn(text: string): boolean {
  try {
    const parsed = JSON.parse(text) as { flags?: Record<string, { on?: unknown } | undefined> };
    return parsed?.flags?.[REFUSE_AUTHOR_FALLBACK_FLAG]?.on === true;
  } catch {
    return false;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main();
