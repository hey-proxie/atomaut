/** Which `src/bin.ts` a launcher file, a link or a command line runs. */
import { readlinkSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

import { agentOrgHome } from "../../paths.ts";
import type { BinAndLauncher, LauncherReads, ShellDependencies } from "../shell-command.types.ts";

const BIN_TS = /\/src\/bin\.ts$/;

const MAX_LINKS = 8;

export const readLink = (path: string): string | null => {
  try {
    return readlinkSync(path);
  } catch {
    return null;
  }
};

/**
 * Whether the launcher file or link at `path` is known to run a copy of the tool other than the one at `current`. False when what it runs cannot be told, a file that is not there included.
 * `reads` gives the files and `home`; links are read from the disk.
 * @param path the launcher file or link to follow
 * @param current the installed tool's `current` folder, which the launcher should run
 * @param reads the files to read and the home folder to expand `~` in
 */
export function doesRunAnotherCopy(path: string, current: string, reads: Omit<LauncherReads, "readlink">): boolean {
  const bin = binOfLauncher(path, { ...reads, readlink: readLink });
  return bin !== null && resolve(bin) !== join(current, "src", "bin.ts");
}

/**
 * The `src/bin.ts` a launcher file runs: a symlink chain of at most `linksLeft` links that ends in one, else the `exec node '<path>/src/bin.ts'` line of a script.
 * @param path the launcher file or link
 * @param dependencies what to read, the links to follow and the home folder
 */
export function binOfLauncher(path: string, dependencies: LauncherReads): string | null {
  let launcher = path;
  for (let linksLeft = MAX_LINKS; linksLeft > 0; linksLeft -= 1) {
    if (BIN_TS.test(launcher)) return launcher;
    launcher = linkedFrom(launcher, dependencies);
  }
  return binOfExecLine(launcher, dependencies);
}

function binOfExecLine(script: string, dependencies: LauncherReads): string | null {
  const exec = /^\s*exec\s+(?:"[^"]*"|'[^']*'|\S+)\s+(["']?)([^"'\s]+\/src\/bin\.ts)\1/m.exec(dependencies.read(script) ?? "");
  return exec === null ? null : expandHome(exec[2], dependencies);
}

/**
 * The file a link at `path` points to, resolved against the link's folder; `path` itself when it is not a link.
 * @param path the launcher file or link
 * @param dependencies the link reader
 */
function linkedFrom(path: string, dependencies: LauncherReads): string {
  const target = dependencies.readlink(path);
  if (target === null) return path;
  return isAbsolute(target) ? target : resolve(dirname(path), target);
}

/**
 * `~`, `$HOME` and `$ATOMAUT_HOME` at the start of a path word, as the shell would expand them; other words are returned as they are.
 * @param word the word from the command line, possibly quoted
 * @param dependencies the home folder and the environment the words expand in
 * @param dependencies.home the person's home folder
 * @param dependencies.env the environment, which holds `ATOMAUT_HOME`
 */
export function expandHome(word: string, { home, env: environment }: Pick<ShellDependencies, "home" | "env">): string {
  const stripped = word.replaceAll(/^["']|["']$/g, "");
  if (stripped === "~" || stripped.startsWith("~/")) return home + stripped.slice(1);
  const variable = /^\$\{?(HOME|ATOMAUT_HOME)\}?(\/.*)?$/.exec(stripped);
  if (variable === null) return stripped;
  return (variable[1] === "HOME" ? home : agentOrgHome(environment, home)) + (variable[2] ?? "");
}

/**
 * The `src/bin.ts` a command line (an alias's words, a function's body) runs: a word that is one, else a word that is a launcher file.
 * @param command the command line, as the alias or function text states it
 * @param dependencies what to read and the home folder to expand `~` in
 */
export function binOfCommand(command: string, dependencies: ShellDependencies): BinAndLauncher {
  const words = command.split(/\s+/).filter((word) => word !== "").map((word) => expandHome(word, dependencies));
  const direct = words.find((word) => BIN_TS.test(word));
  if (direct !== undefined) return { bin: direct, launcher: null };
  const launcher = words.find((word) => isAbsolute(word) && (dependencies.read(word) !== null || dependencies.readlink(word) !== null));
  return { bin: launcher === undefined ? null : binOfLauncher(launcher, dependencies), launcher: launcher ?? null };
}
