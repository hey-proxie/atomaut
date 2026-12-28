/** module: re-point the systemd units that still name a path in the tool's old home, once that path is gone and stands in the new one (HEY-258) */
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { attempt, messageOf } from "../../lib/attempt.ts";
import { hasMoved } from "../migration/folder-move.ts";
import { NEW_HOME, OLD_HOME, toolHomeFolder } from "../tool-copy/tool-home-migration.ts";
import { nameStamp, replaceKeepingCopy } from "../write-atomic.ts";
import type { WarnLine } from "./index.types.ts";
import type { Machine, Pass } from "./unit-home-references.types.ts";

/** systemd's specifier for the person's home directory. */
const HOME_SPECIFIER = "%h";

/**
 * Point each unit and drop-in of the person's systemd directory that names a missing path of the old home at the same path of the new one, keeping a copy of what it was. Nothing is started or
 * restarted: a timer's job would then run off its day. Telling systemd to reload is the caller's, which has its own units to tell it of. macOS has no such units.
 *
 * It exists because an update rewrites only the tool's own services, so a unit left from when the host served a project kept naming `~/.agent-org`. Each path is judged on its own, and never on whether
 * the old home is gone: it can still stand with a few files left in it. Once the old home is only the link a move leaves, every path that stands in the new one has moved.
 * @param services the machine: its platform and the person's home
 * @param warn where a file that could not be re-pointed is said
 * @param leave the names of units about to be deleted, which are left as they are
 * @returns one line per file rewritten
 */
export function repointUnitHomes(services: Machine, warn: WarnLine, leave: readonly string[] = []): string[] {
  if (services.platform !== "linux") return [];
  const pass = { home: services.home, stamp: nameStamp(), warn };
  return unitFiles(join(services.home, ".config", "systemd", "user"), warn).filter((file) => !leave.includes(basename(file))).flatMap((file) => repointFile(file, pass));
}

/**
 * The units in `directory` and the drop-ins of its `*.service.d` directories; none when there is no `directory`. A directory that cannot be listed is said on `warn`.
 * @param directory the folder to read the units from
 * @param warn where a folder that cannot be listed is said
 */
function unitFiles(directory: string, warn: WarnLine): string[] {
  return listed(directory, warn).flatMap((name) => {
    if (name.endsWith(".service")) return [join(directory, name)];
    return name.endsWith(".service.d") ? dropInsOf(join(directory, name), warn) : [];
  });
}

const dropInsOf = (directory: string, warn: WarnLine): string[] => listed(directory, warn).filter((name) => name.endsWith(".conf")).map((name) => join(directory, name));

/**
 * The names in `directory`, sorted; none when it is not there, or cannot be listed, which is said on `warn`.
 * @param directory the folder to list
 * @param warn where a folder that cannot be listed is said
 */
function listed(directory: string, warn: WarnLine): string[] {
  const names = attempt(() => (existsSync(directory) ? readdirSync(directory).toSorted((a, b) => (a < b ? -1 : Number(a > b))) : []));
  if (names.ok) return names.value;
  warn(`atomaut update: ${directory} was not read: ${messageOf(names.error)}`);
  return [];
}

/** The line for `file` once it is re-pointed on `pass`, or none. A file that cannot be read or written is said, and the update goes on. */
function repointFile(file: string, pass: Pass): string[] {
  const done = attempt(() => repointedFile(file, pass));
  if (done.ok) return done.value;
  pass.warn(`atomaut update: ${file} was not re-pointed: ${messageOf(done.error)}`);
  return [];
}

/** Rewrite `file` when it names a moved path, on `pass`. A symlink is never written through (it may lead into a checkout) and never replaced: it is said instead. A masked unit's target is not a file, and is left. */
function repointedFile(file: string, pass: Pass): string[] {
  const text = readFileSync(file, "utf8");
  const next = repointed(text, pass.home);
  if (next === text) return [];
  if (!isLinked(file)) return [rewrite(file, next, pass)];
  if (!isAlias(file)) pass.warn(`atomaut update: ${file} is a link and names a path in ${join(pass.home, OLD_HOME)} that is gone, so it was not rewritten`);
  return [];
}

const isLink = (path: string): boolean => lstatSync(path).isSymbolicLink();

/** Whether writing `file` would go through a link: it is one, or it is a drop-in of a directory that is one. */
const isLinked = (file: string): boolean => isLink(file) || (dirname(file).endsWith(".service.d") && isLink(dirname(file)));

/** Whether `file` is another name for a unit of its own directory, which the pass re-points under that name. */
const isAlias = (file: string): boolean => isLink(file) && dirname(realpathSync(file)) === realpathSync(dirname(file)) && realpathSync(file).endsWith(".service");

/** Write `next` to `file` in its own mode, keeping a copy of what it was, named by `stamp`, and say it with the tool homes under `home`. @returns that line */
function rewrite(file: string, next: string, { home, stamp }: Pass): string {
  const copy = replaceKeepingCopy(file, next, stamp);
  return `pointed ${file} from ${join(home, OLD_HOME)} to ${join(home, NEW_HOME)} (the old copy is ${copy})`;
}

/** `text` with each moved path of the old home, as `home` or `%h` spells it, named under the new one. Comment lines are left as they are. */
function repointed(text: string, home: string): string {
  const oldPath = new RegExp(String.raw`(?<![\w./%])(${escaped(home)}|${HOME_SPECIFIER})/${escaped(OLD_HOME)}(?=[/\s"':;,]|$)([^\s"':;,\\]*)`, "g");
  const newPath = (path: string, root: string, rest: string): string => (hasPathMoved(rest, home) ? `${root}/${NEW_HOME}${rest}` : path);
  return text.split("\n").map((line) => (/^\s*[#;]/.test(line) ? line : line.replace(oldPath, newPath))).join("\n");
}

/** Whether the path `rest` of a tool home is gone from the old home under `home`, or is there only through the link a move leaves, and stands in the new one. */
function hasPathMoved(rest: string, home: string): boolean {
  const { old, next } = toolHomeFolder(home);
  return (hasMoved({ old, next }) || !existsSync(join(old, rest))) && existsSync(join(next, rest));
}

const escaped = (literal: string): string => RegExp.escape(literal);
