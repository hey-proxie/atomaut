/**
 * WHICH FILES ARE A COMMAND'S MODULE AND NOT ITS PROGRAM. A command is a script that starts it and a module that holds its code. Node loads a module that is started, does nothing and exits 0,
 * so a unit that starts one looks like it succeeds on every run. The answer is read from the command table and from what its scripts import, and not guessed from the module's own text.
 */
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { COMMANDS } from "../../commands.ts";
import type { ModuleOwner, PathTest } from "./command-modules.types.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

/**
 * The command whose module `path` is, in whichever copy of the tool it lies.
 * @param path the absolute path a unit starts
 * @param isThere says whether a path exists
 */
export function moduleOwnerOf(path: string, isThere: PathTest): ModuleOwner | undefined {
  const modules = commandModules();
  const starts = path.matchAll(/\/(?=(?:src|plugins)\/)/g).map(({ index }) => index);
  const root = starts.find((index) => modules.has(path.slice(index + 1)) && isThere(join(path.slice(0, index), "src", "commands.ts")));
  return root === undefined ? undefined : modules.get(path.slice(root + 1));
}

/** Every module of a command that has a thin script, by its path from the tool's root, with the script that starts it. */
export function commandModules(): ReadonlyMap<string, ModuleOwner> {
  const programs = Object.entries(COMMANDS).map(([command, file]) => ({ command, script: relative(ROOT, join(ROOT, "src", file)) }));
  const started = new Set(programs.map(({ script }) => script));
  const owned = programs.flatMap(({ command, script }) => modulesOf(script).map((module): [string, ModuleOwner] => [module, { command, script }]));
  return new Map(owned.filter(([module]) => !started.has(module)));
}

/**
 * The files of ours that a thin script imports, at the top or with `await import`, and the one it is named after: `src/commands/host-units-cli.ts` starts what `src/host-units/` did.
 * A program with code of its own is no thin script: what it imports may well be another program.
 * @param script its path from the tool's root
 */
function modulesOf(script: string): string[] {
  const source = readFileSync(join(ROOT, script), "utf8");
  if (!source.startsWith("#!") || /^(?:export|(?:async )?function)\b/m.test(source)) return [];
  const imported = source.matchAll(/(?:^(?:import|\}) .*from |\bawait import\()"(\.[^"]+)"\)?;$/gm).map(([, specifier]) => join(dirname(script), specifier));
  return [...imported, script.replace(/^src\/commands\/(.*)-cli\.ts$/, "src/$1.ts")];
}
