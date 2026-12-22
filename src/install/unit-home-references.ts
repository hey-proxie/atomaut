/** module: re-point the systemd units that still name a path in the tool's old home, once that path is gone and stands in the new one (HEY-258) */
import { copyFileSync, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { writeAtomic } from "./write-atomic.ts";
import { attempt, messageOf } from "../lib/attempt.ts";
import { NEW_HOME, OLD_HOME } from "./tool-home-migration.ts";
import type { ServiceDeps } from "./service.ts";

/** systemd's specifier for the person's home directory. */
const HOME_SPECIFIER = "%h";

type Warn = (line: string) => void;

/** What a pass over the units works with: the person's home, the stamp its copies are named by, and where a file it could not re-point is said. */
type Pass = Readonly<{ home: string; stamp: string; warn: Warn }>;

type Machine = Pick<ServiceDeps, "platform" | "home" | "run">;

/**
 * Point each unit and drop-in of the person's systemd directory that names a missing path of the old home at the same path of the new one, keeping a copy of what it was. Nothing is started or
 * restarted: a timer's job would then run off its day. macOS has no such units.
 *
 * It exists because an update rewrites only the tool's own services, so a unit left from when the host served a project kept naming `~/.agent-org`. Each path is judged on its own, and never on whether
 * the old home is gone: it can still stand with a few files left in it.
 * @param services the machine: its platform, the person's home and the runner `systemctl` goes through
 * @param warn where a file that could not be re-pointed is said
 * @returns one line per file rewritten
 */
export function repointUnitHomes(services: Machine, warn: Warn): string[] {
  if (services.platform !== "linux") return [];
  const pass = { home: services.home, stamp: new Date().toISOString().replace(/[:.]/g, "-"), warn };
  const lines = unitFiles(join(services.home, ".config", "systemd", "user"), warn).flatMap((file) => repointFile(file, pass));
  if (lines.length > 0) reload(services, warn);
  return lines;
}

/** The units in `dir` and the drop-ins of its `*.service.d` directories; none when there is no `dir`. A directory that cannot be listed is said on `warn`. */
function unitFiles(dir: string, warn: Warn): string[] {
  return listed(dir, warn).flatMap((name) => {
    if (name.endsWith(".service")) return [join(dir, name)];
    return name.endsWith(".service.d") ? dropInsOf(join(dir, name), warn) : [];
  });
}

const dropInsOf = (dir: string, warn: Warn): string[] => listed(dir, warn).filter((name) => name.endsWith(".conf")).map((name) => join(dir, name));

/** The names in `dir`, sorted; none when it is not there, or cannot be listed, which is said on `warn`. */
function listed(dir: string, warn: Warn): string[] {
  const names = attempt(() => (existsSync(dir) ? readdirSync(dir).sort() : []));
  if (names.ok) return names.value;
  warn(`atomaut update: ${dir} was not read: ${messageOf(names.error)}`);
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
  const copy = `${file}.bak-${stamp}`;
  copyFileSync(file, copy);
  writeAtomic(file, next, statSync(file).mode & 0o777);
  return `pointed ${file} from ${join(home, OLD_HOME)} to ${join(home, NEW_HOME)} (the old copy is ${copy})`;
}

/** `text` with each moved path of the old home, as `home` or `%h` spells it, named under the new one. Comment lines are left as they are. */
function repointed(text: string, home: string): string {
  const oldPath = new RegExp(`(?<![\\w./%])(${escaped(home)}|${HOME_SPECIFIER})/${escaped(OLD_HOME)}(?=[/\\s"':;,]|$)([^\\s"':;,\\\\]*)`, "g");
  const newPath = (path: string, root: string, rest: string): string => (hasMoved(rest, home) ? `${root}/${NEW_HOME}${rest}` : path);
  return text.split("\n").map((line) => (/^\s*[#;]/.test(line) ? line : line.replace(oldPath, newPath))).join("\n");
}

/** Whether the path `rest` of a tool home is gone from the old home under `home` and stands in the new one. */
const hasMoved = (rest: string, home: string): boolean => !existsSync(join(home, OLD_HOME, rest)) && existsSync(join(home, NEW_HOME, rest));

const escaped = (literal: string): string => literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Tell systemd of the rewritten units through `services`; a refusal is said on `warn`. */
function reload(services: Pick<ServiceDeps, "run">, warn: Warn): void {
  const { status, stderr } = services.run("systemctl", ["--user", "daemon-reload"]);
  if (status !== 0) warn(`atomaut update: systemd was not told to reload the re-pointed units: ${stderr.trim()}`);
}
