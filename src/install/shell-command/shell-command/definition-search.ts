/** Where the start-up files define `atomaut` as an alias or a function: the definition that wins, and its body. */
import { basename } from "node:path";

import type { Definition, DefinitionSearch, ShellDependencies } from "../shell-command.types.ts";
import { expandHome } from "./launcher-target.ts";

const ALIAS_LINE = /^\s*alias\s+(?:-\S+\s+)?atomaut=/;

const FUNCTION_LINE = /^\s*(?:function\s+atomaut\b|atomaut\s*\(\s*\))/;

const SOURCE_LINE = /^\s*(?:source|\.)\s+(["']?)([^"'\s;]+)\1/;

/**
 * The definition of an alias or function that wins: the last one the shell reads. Null when no start-up file defines it.
 * @param shell the shell whose start-up files are read
 * @param kind whether the definition is an alias or a function
 * @param dependencies what to read and the home folder the start-up files are in
 */
export function findDefinition(shell: string, kind: "alias" | "function", dependencies: ShellDependencies): Definition | null {
  return startupFiles(shell, dependencies).flatMap((file) => definitionsIn({ file, kind, deps: dependencies })).at(-1) ?? null;
}

/**
 * Every definition of `atomaut` of this kind in `file` and the files it sources (one level deep), in reading order.
 * @param options the file to read and how deep the reading already is
 * @param options.file the start-up file to read
 * @param options.kind whether the definition is an alias or a function
 * @param options.deps what to read and the home folder that sourced paths expand in
 * @param options.depth how many files deep the reading already is
 */
function definitionsIn(options: DefinitionSearch): Definition[] {
  const { file, kind, deps: dependencies, depth = 0 } = options;
  const lines = (dependencies.read(file) ?? "").split("\n");
  const found: Definition[] = [];
  for (const [index, line] of lines.entries()) {
    if (!/^\s*#/.test(line)) found.push(...definitionsInLine({ file, kind, deps: dependencies, depth }, line, index));
  }
  return found;
}

/**
 * The definitions a line of a start-up file makes, and those of the file it sources when that is within the depth allowed.
 * @param options the file, the kind of definition, the seams and how deep the reading has gone
 * @param options.file the start-up file the line is in
 * @param options.kind whether the definition is an alias or a function
 * @param options.deps what to read and the home folder that sourced paths expand in
 * @param options.depth how many files deep the reading already is
 * @param line the line to read
 * @param index the line's index in its file
 */
function definitionsInLine({ file, kind, deps: dependencies, depth }: Required<DefinitionSearch>, line: string, index: number): Definition[] {
  const found: Definition[] = (kind === "alias" ? ALIAS_LINE : FUNCTION_LINE).test(line) ? [{ file, line: index + 1 }] : [];
  const sourced = SOURCE_LINE.exec(line);
  if (sourced !== null && depth < 1) found.push(...definitionsIn({ file: expandHome(sourced[2], dependencies), kind, deps: dependencies, depth: depth + 1 }));
  return found;
}

/**
 * The start-up files a login, interactive shell reads, in the order it reads them.
 * @param shell the shell whose start-up files are listed
 * @param dependencies the home folder and the environment, which holds `ZDOTDIR`
 */
function startupFiles(shell: string, dependencies: ShellDependencies): string[] {
  const isZsh = basename(shell) === "zsh";
  const directory = isZsh ? dependencies.env.ZDOTDIR ?? dependencies.home : dependencies.home;
  const names = isZsh ? [".zshenv", ".zprofile", ".zshrc", ".zlogin"] : [".bash_profile", ".bash_login", ".profile", ".bashrc"];
  return names.map((name) => `${directory}/${name}`);
}

/**
 * The body of a function whose definition is at `defined`: its line, up to the closing line, for the words it runs.
 * @param defined where the function is defined, or null when no file defines it
 * @param dependencies what to read the start-up file with
 */
export function bodyAt(defined: Definition | null, dependencies: ShellDependencies): string {
  if (defined === null || defined.line === null) return "";
  const lines = (dependencies.read(defined.file) ?? "").split("\n").slice(defined.line - 1);
  const end = lines.findIndex((line, index) => (index === 0 ? /\}\s*$/.test(line) && line.includes("{") : line.trim() === "}"));
  return lines.slice(0, end === -1 ? 1 : end + 1).join("\n");
}
