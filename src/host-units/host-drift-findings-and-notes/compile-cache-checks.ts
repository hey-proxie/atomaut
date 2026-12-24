/**
 * Where the shipped units and the interactive shell keep the Node compile cache: the drift finding for each unit, and the notes on `~/.zshenv`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { environmentDeclarations, shippedUnitNames, shippedUnitText, type ShippedDeps } from "../shipped-unit-texts-and-declarations.ts";
import type { Finding } from "./finding-types.ts";

/**
 * WHERE A UNIT'S NODE PROCESSES KEEP V8'S COMPILE CACHE (#2458). `tsc`, `eslint`, `rstest` and `changeset`
 * each call `module.enableCompileCache()` with no directory, and with `NODE_COMPILE_CACHE` unset Node then
 * writes `<os.tmpdir()>/node-compile-cache`. The entry is keyed by source text AND path, so the same file in
 * two worktrees is two entries: measured 895 files from one `pnpm run lint`, and 141,353 inodes in the
 * 2026-09-25 outage. A unit that runs any of them via `pnpm run` inherits its cache from the unit, never from
 * `~/.zshenv`, which only a login shell reads.
 */
const COMPILE_CACHE_ENV = "NODE_COMPILE_CACHE";

/** A directory under a home's `.cache`: the `%h` specifier, or an absolute `/home/<user>` (a unit cannot expand `~`). */
const HOME_CACHE_DIRECTORY = /^(?:%h|\/home\/[A-Za-z0-9._-]+)\/\.cache\/[^/\s]+/;

/**
 * EVERY SHIPPED `.service` whose compile cache is not under a home's `.cache`, the unit that says nothing
 * included: it gets the default, which is the system temp directory.
 * @param deps the shipped units and their unit texts
 */
export function compileCacheDrift(deps: ShippedDeps & { shippedDir?: string; readDir?: typeof readdirSync; read?: typeof readFileSync; } = {}): Finding[] {
  return shippedUnitNames(deps)
    .filter((unit) => unit.endsWith(".service"))
    .flatMap((unit) => {
      const directory = declaredCompileCache(String(shippedUnitText(unit, deps)));
      if (directory !== null && HOME_CACHE_DIRECTORY.test(directory)) return [];
      return [compileCacheFinding(unit, directory)];
    });
}

function compileCacheFinding(unit: string, directory: string | null): Finding {
  return { unit, problem: "COMPILE CACHE NOT UNDER THE HOME'S .cache",
    detail: directory === null
      ? "it declares no `Environment=NODE_COMPILE_CACHE=...` line, so `tsc`/`eslint`/`rstest` write "
        + "the compile cache under the system temp directory, one entry per file per checkout path"
      : `it sets \`NODE_COMPILE_CACHE=${directory}\`, which is not under a home's \`.cache\``
    + ". Add `Environment=NODE_COMPILE_CACHE=%h/.cache/node-compile-cache` (#2458)." };
}

/**
 * The compile-cache directory a unit's `Environment=` lines leave in force, or `null` when it declares none.
 * @param unitText @returns {string | null}
 */
export function declaredCompileCache(unitText: string | null): string | null {
  const declared = environmentDeclarations(unitText, COMPILE_CACHE_ENV);
  return declared.length === 0 ? null : declared[declared.length - 1].value;
}

/** The file every interactive agent shell reads first, and so the one place its `NODE_COMPILE_CACHE` can come from (#2552). */
export const GLOBAL_ZSHENV = `${process.env.HOME ?? ""}/.zshenv`;

/**
 * WHETHER `~/.zshenv` EXPORTS A COMPILE CACHE UNDER THE HOME'S `.cache`, reported and NEVER a failure (#2552).
 * `compileCacheDrift` reads the shipped `.service` files; an interactive agent session reads no unit, only
 * this file, so a fresh host or a re-created account regresses to the system temp directory (`/tmp`, a
 * RAM-backed tmpfs: 895 files from one `pnpm run lint`) and nothing said so. Not a failure for
 * `hostIdentityNotes`'s reason: the remedy is an edit to a person's dotfile that `host:install` must not make.
 * A file that cannot be read is a finding here too, since its absence is exactly the regression.
 * @param [deps]
 * @param deps.zshenvPath the string
 * @param deps.home the string
 * @param deps.read the read
 * @returns
 */
export function compileCacheNotes({ zshenvPath = GLOBAL_ZSHENV, home = process.env.HOME ?? "",
  read = readFileSync }: { zshenvPath?: string; home?: string; read?: typeof readFileSync; } = {}): Finding[] {
  const zshenv = readZshenv(zshenvPath, read);
  if ("unreadable" in zshenv) return [zshenvNote(zshenvPath, zshenv.unreadable)];
  return exportNotes(zshenvPath, zshenvCompileCache(zshenv.text), home);
}

/** The note on what `zshenvPath` exports, `exported`, for `home`: none for a default under the home's `.cache` that yields to the session's value. */
function exportNotes(zshenvPath: string, exported: string | null, home: string): Finding[] {
  const yields = exported === null ? null : YIELDS_TO_THE_SESSION.exec(exported);
  const value = yields ? yields[1]! : exported;
  if (value === null) return [zshenvNote(zshenvPath, "it has no `export NODE_COMPILE_CACHE=` line")];
  if (!isUnderHomeCache(value, home)) return [zshenvNote(zshenvPath, `it exports \`NODE_COMPILE_CACHE=${value}\`, which is not under \`$HOME/.cache\``)];
  return yields ? [] : [replacesRunCacheNote(zshenvPath, value)];
}

/** Whether `value` names a directory under the `.cache` of `home`, in any of a shell's spellings of it. */
function isUnderHomeCache(value: string, home: string): boolean {
  return ["$HOME/.cache/", "${HOME}/.cache/", ...(home === "" ? [] : [`${home}/.cache/`])].some((prefix) => value.startsWith(prefix));
}

function readZshenv(zshenvPath: string, read: typeof readFileSync): { text: string } | { unreadable: string } {
  try {
    return { text: String(read(zshenvPath, "utf8")) };
  } catch (cause) {
    return { unreadable: `it could not be read (${cause instanceof Error ? cause.message : cause})` };
  }
}

/**
 * The value of the LAST `export NODE_COMPILE_CACHE=` line in a `.zshenv` (the one zsh leaves in force), or
 * `null` when there is none. Comments are skipped, and one surrounding pair of quotes is dropped.
 * @param text @returns {string | null}
 */
function zshenvCompileCache(text: string): string | null {
  const values = text.split("\n").flatMap((line) => {
    const declared = /^\s*export\s+NODE_COMPILE_CACHE=(.*?)(?:\s+#.*)?\s*$/.exec(line);
    return declared ? [declared[1].replace(/^(["'])(.*)\1$/, "$2")] : [];
  });
  return values.at(-1) ?? null;
}

/** `${NODE_COMPILE_CACHE:-<default>}`: the export keeps the cache a session was started with, and `<default>` is what a shell without one gets. */
const YIELDS_TO_THE_SESSION = /^\$\{NODE_COMPILE_CACHE:-(.*)\}$/;

/** The line `.zshenv` should hold. */
const ZSHENV_LINE = 'export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-$HOME/.cache/node-compile-cache}"';

/** HEY-320: zsh reads `.zshenv` for every command, so a plain export of `value` in the file `unit` replaces the private cache the board gave a run. */
function replacesRunCacheNote(unit: string, value: string): Finding {
  return { unit, problem: "INTERACTIVE SHELLS REPLACE A RUN'S OWN COMPILE CACHE",
    detail: `it exports \`NODE_COMPILE_CACHE=${value}\` whatever the shell was started with, so a run's commands write the shared cache and not the run's own, which goes when the run ends. `
      + `Not a failure, and \`host:install\` will not change it: write \`${ZSHENV_LINE}\` in its place (HEY-320).` };
}

/**
 * @param unit the file that exports the cache, or lacks it
 * @param why what is wrong with the file, in words
 */
function zshenvNote(unit: string, why: string): Finding {
  return { unit, problem: "INTERACTIVE SHELLS GET NO COMPILE CACHE UNDER THE HOME",
    detail: `${why}, so \`tsc\`/\`eslint\`/\`rstest\` in an agent session write the compile cache under /tmp, one `
      + "entry per file per checkout path. Not a failure, and `host:install` will not change it: add "
      + `\`${ZSHENV_LINE}\` to it (#2458, docs/known-gaps.md §50).` };
}
