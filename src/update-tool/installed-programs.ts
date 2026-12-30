/** The programs the installed units and launcher run, and which of them a release would take away (a11ign/a11ign#4392). */

import { readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

import { thrownFields } from "../lib/thrown.ts";
import type { InstalledPrograms, LostPrograms, ProgramHolder, ProgramReaders, ProgramsLostQuery } from "../update-tool.types.ts";

/** A file a command line can run: what the installed units and the launcher name. */
const PROGRAM_FILE = /\.(?:[cm]?[jt]s|sh)$/;

/** Where a relative path in a unit resolves when the unit names no `WorkingDirectory`: nowhere under a checkout. */
const NO_DIRECTORY = "/";

/**
 * Every installed service of the project's prefix and the installed launcher, as text. A launcher that is not there is skipped (a host without one has nothing to break);
 * any other read failure is thrown, so the caller says it could not look rather than reading "no holders" as "nothing at risk".
 * @param [deps] @returns {ProgramHolder[]}
 * @param deps.installedDir the string
 * @param deps.prefix the string
 * @param deps.launcher the string
 */
export function readProgramHolders({ installedDir, prefix, launcher }: InstalledPrograms,
  { read = readFileSync, readDir: readDirectory = readdirSync }: ProgramReaders = {}): ProgramHolder[] {
  const units = (readDirectory(installedDir) as string[]).map(String).filter((name) => name.startsWith(prefix) && name.endsWith(".service"))
    .map((name) => ({ holder: name, text: String(read(join(installedDir, name), "utf8")) }));
  try {
    return [...units, { holder: "the atomaut launcher", text: String(read(launcher, "utf8")) }];
  } catch (error) {
    if (thrownFields(error).code === "ENOENT") return units;
    throw new Error(`cannot read the installed launcher ${launcher}`, { cause: error });
  }
}

/**
 * The programs the holders run that the tracked tree has at HEAD and `tag` lacks. Git's tree, not the disk: an untracked `node_modules/tsx/...` is named by the same unit
 * line and is not the release's to keep. Empty when the move takes nothing a holder runs, which includes a program that is already absent (nothing left to lose).
 * @param move @returns {LostPrograms[]}
 * @param move.tag The programs the holders run that the tracked tree has at HEAD and `tag` lacks.
 * @param move.holders the list of ProgramHolder
 * @param move.root the string
 * @param move.run the function
 */
export function programsLostByMove({ tag, holders, root, run }: ProgramsLostQuery): LostPrograms[] {
  const filesAt = (ref: string) => new Set(run(["ls-tree", "-r", "--name-only", ref]).split("\n"));
  const [now, then] = [filesAt("HEAD"), filesAt(`refs/tags/${tag}`)];
  return holders
    .map(({ holder, text }) => ({ holder, programs: programsNamedBy(text, root).filter((path) => now.has(path) && !then.has(path)) }))
    .filter(({ programs }) => programs.length > 0);
}

/**
 * The tracked files, relative to `root`, that a unit's `Exec*=` lines or the launcher's `exec` line name. Read by SHAPE (a token ending in a source extension, resolved against
 * the unit's last `WorkingDirectory=`), because this file must not import `host-units/` (see `longRunningUnits`); `node_modules/...` and the like are named by the same
 * tokens and are dropped later by `programsLostByMove`, which asks git rather than the disk.
 * @param text @param {string} root @returns {string[]}
 */
export function programsNamedBy(text: string, root: string): string[] {
  const directory = text.matchAll(/^WorkingDirectory=-?(.*)$/gm).map((m) => m[1].trim()).toArray().at(-1) || NO_DIRECTORY;
  const commands = text.matchAll(/^(?:Exec[A-Za-z]*=|exec\s)(.*)$/gm).map((m) => m[1]).toArray();
  const named = commands.flatMap((command) => command.split(/[\s=]+/))
    .map((token) => token.replaceAll(/^["']|["']$/g, ""))
    .filter((token) => PROGRAM_FILE.test(token))
    .map((token) => relative(root, resolve(directory, token)));
  return [...new Set(named.filter((path) => path !== "" && !path.startsWith("..") && !isAbsolute(path)))];
}
