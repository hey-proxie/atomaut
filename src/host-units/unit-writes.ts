/**
 * Writing the shipped units and tmpfiles rules into the host: the refusals an install makes before it writes, the classification of the entries the directories hold, and the project's own units directory.
 */
import { shippedUnitsWithoutHostVariable } from "./unit-host-variable.ts";
import type { UnitsInstallDependencies } from "./unit-install-types.types.ts";
import type { UnitWrites } from "./unit-install-types.types.ts";
import { readdirSync, readFileSync, mkdirSync, writeFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { TEMPLATE_SUFFIX, readUnitsDeclaration } from "../host/host-config.ts";
import { HOST_DATA_ENTRIES, INSTALLED_DIR, PROJECT_UNITS_DIR, SHIPPED_DIR, TOOL_ENTRIES, namesIn, shippedContext, shippedUnitNames, shippedUnitText, TOOL_FOLDERS, type ShippedDeps, type UnitsDeclaration } from "./shipped-unit-texts-and-declarations.ts";
import { keepPrevious, textIfThere } from "./keep-previous.ts";
import type { KeepDependencies } from "./keep-previous.types.ts";
import { type Finding } from "./host-drift-findings-and-notes.ts";

/** Where `systemd-tmpfiles --user` reads its rules from, which is what `systemd-tmpfiles-clean.timer` (a USER unit on this host) runs over. */
export const USER_TMPFILES_DIR = `${process.env.HOME ?? ""}/.config/user-tmpfiles.d`;

/** The shipped `*.tmpfiles.conf.in` files: the name without that suffix is the name the rule is installed under, as `<name>.conf`. */
const TMPFILES_SUFFIX = `.tmpfiles.conf${TEMPLATE_SUFFIX}`;

/**
 * What {@link keepPrevious} needs of an install's own seams: it reads, lists and writes where the install does, and says its lines where the install says its own.
 * @param deps the install's seams
 * @param deps.read reads where the install does
 * @param deps.readDir lists where the install does
 * @param deps.write writes where the install does
 * @param out where the install says its lines
 */
const keepDeps = (deps: { read?: typeof readFileSync; readDir?: typeof readdirSync; write?: typeof writeFileSync }, out: (line: string) => void): KeepDependencies =>
  ({ read: deps.read, readDir: deps.readDir, write: deps.write, out: (line) => out(`${line}\n`) });

/**
 * Refuse what may not be installed, then write the units and the tmpfiles rules: every one, or only those that differ. The step both installs share.
 * `readDir` IS INJECTED THROUGH TO BOTH DISCOVERIES (the orphan lookup of `hostUnitsInstall` too): a hard-wired `readdirSync` once left the removal path unreachable by a test, so deleting
 * the ENTIRE removal loop killed zero tests -- found by mutating it.
 * @param deps the seams the units are installed with
 * @param given the seam the pass is asked with
 * @param given.onlyChanged when set, writes only the units that differ
 */
export function writeAllShippedUnits(deps: UnitsInstallDependencies, { onlyChanged }: { onlyChanged: boolean }): { units: string[]; writes: UnitWrites } {
  const { installedDir = INSTALLED_DIR, mkdir = mkdirSync } = deps;
  refuseUnclassified(deps);
  refuseUnitsWithoutHostVariable(deps);
  const units = shippedUnitNames(deps);
  mkdir(installedDir, { recursive: true });
  const writes = writeShippedUnits(units, { ...deps, onlyChanged });
  installTmpfiles({ ...deps, onlyChanged });
  return { units, writes };
}

/**
 * An install REFUSES while an entry is classified nowhere: it would copy whatever a glob matched.
 * @param deps the seams the classification is asked with
 */
function refuseUnclassified(deps: Parameters<typeof unclassifiedInLiveTree>[0]) {
  const refused = unclassifiedInLiveTree(deps);
  if (refused.length === 0) return;
  throw new Error(`cannot install: ${refused.map((f) => `${f.unit}: ${f.problem}`).join("; ")} -- ${refused[0].detail}`);
}

/**
 * The classification, asked of the LIVE trees, or of a fixture whose caller HANDS the project's declaration (`units`): a test's own
 * directory of stand-in units is not a place `TOOL_ENTRIES` has an opinion about unless it says whose partition to read it against.
 * @param deps the seams, and an optional `units` declaration the classification is read against
 */
export function unclassifiedInLiveTree(deps: ShippedDeps & { units?: UnitsDeclaration; }) {
  return deps.shippedDir === undefined || deps.units !== undefined ? unclassifiedEntries(deps) : [];
}

/**
 * #2620: THE EIGHTEENTH ENTRY. Every file in the tool's host directory must be one the tool records (`TOOL_ENTRIES`), and every unit in
 * the project's directory one its declaration lists (`units.own`); a file that is neither is REFUSED, named, rather than adopted by
 * whichever glob it happens to match -- `shippedUnits` matches on a suffix, so a stray `.service` would otherwise be installed as the
 * tool's or the project's on nothing but its extension. `gh-leads-workspaces.txt` is refused too, saying where it went.
 * @param deps the seams, and an optional `units` declaration
 */
export function unclassifiedEntries(deps: ShippedDeps & { units?: UnitsDeclaration; } = {}): Finding[] {
  const { shippedDir = SHIPPED_DIR, readDir = readdirSync, units } = deps;
  const { projectDir } = shippedContext(deps);
  const own = new Set((units ?? readUnitsDeclaration()).own);
  return [...strayEntries(shippedDir, readDir), ...foreignEntries(projectDir, readDir, own)];
}

/**
 * The entries of the shipped directory that the tool classifies nowhere: not one of `TOOL_ENTRIES` or `TOOL_FOLDERS`.
 * @param shippedDir the directory the units are shipped from
 * @param readDir lists the directory
 */
function strayEntries(shippedDir: string, readDir: typeof readdirSync): Finding[] {
  const tool = new Set([...TOOL_ENTRIES, ...TOOL_FOLDERS]);
  return namesIn(shippedDir, readDir).filter((name) => !tool.has(name)).map((name) => ({
    unit: name, problem: "UNCLASSIFIED ENTRY",
    detail: Object.hasOwn(HOST_DATA_ENTRIES, name)
      ? `${name} is host data now: it is \`${HOST_DATA_ENTRIES[name]}\` in host.json, and is rendered rather than shipped`
      : `${shippedDir} holds ${name}, which is not one of the tool's ${TOOL_ENTRIES.length} entries. Add it to TOOL_ENTRIES in `
        + "host-units.ts if it is the tool's, or move it to the project's `.agent-org/units/` and list it in `units.own`",
  }));
}

/**
 * The entries of the project's units directory that its declaration does not list in `units.own`.
 * @param projectDir the project's units directory, or null when the run reads none
 * @param readDir lists the directory
 * @param own the units the declaration lists
 */
function foreignEntries(projectDir: string | null, readDir: typeof readdirSync, own: Set<string>): Finding[] {
  if (projectDir === null) return [];
  return namesIn(projectDir, readDir).filter((name) => !own.has(name)).map((name) => ({
    unit: name, problem: "UNCLASSIFIED ENTRY",
    detail: `${projectDir} holds ${name}, which the project's declaration does not list in \`units.own\`. List it there, or remove it`,
  }));
}

/**
 * An install REFUSES a unit that would start without `ATOMAUT_HOST` (#3039), before anything is written.
 * @param deps the seams the units are read with
 */
function refuseUnitsWithoutHostVariable(deps: Parameters<typeof shippedUnitsWithoutHostVariable>[0]) {
  const refused = shippedUnitsWithoutHostVariable(deps);
  if (refused.length === 0) return;
  throw new Error(`cannot install: ${refused.map((f) => `${f.unit}: ${f.problem}`).join("; ")} -- ${refused[0].detail}`);
}

/**
 * Copies each shipped tmpfiles rule into the user's rule directory (a11ign/a11ign#3849). VERBATIM, never rendered: the rule says `%h`, which
 * systemd expands, so there is no host value to fill in and the installed bytes are the shipped bytes. Idempotent, like the units beside it.
 * @param deps the shipped directory, the rules' directory and the seams the copies are made with
 * @returns the rule files it wrote
 */
export function installTmpfiles(deps: ShippedDeps & { tmpfilesDir?: string; write?: typeof writeFileSync; mkdir?: typeof mkdirSync; out?: (line: string) => void; onlyChanged?: boolean; } = {}): string[] {
  const { shippedDir = SHIPPED_DIR, readDir = readdirSync, tmpfilesDir = USER_TMPFILES_DIR, mkdir = mkdirSync } = deps;
  const rules = namesIn(shippedDir, readDir).filter((name) => name.endsWith(TMPFILES_SUFFIX));
  if (rules.length > 0) mkdir(tmpfilesDir, { recursive: true });
  return rules.flatMap((rule) => installTmpfilesRule(rule, deps));
}

/**
 * Copies one shipped tmpfiles rule into the user's rule directory, verbatim, unless the same text is there already.
 * @param rule the rule's file name in the shipped directory
 * @param deps the shipped and rules directories, and the seams the copy is made with
 */
function installTmpfilesRule(rule: string, deps: ShippedDeps & { tmpfilesDir?: string; write?: typeof writeFileSync; mkdir?: typeof mkdirSync; out?: (line: string) => void; onlyChanged?: boolean; }): string[] {
  const { shippedDir = SHIPPED_DIR, tmpfilesDir = USER_TMPFILES_DIR, write = writeFileSync, read = readFileSync, out = (text) => process.stdout.write(text), onlyChanged = false } = deps;
  const installed = `${rule.slice(0, -TMPFILES_SUFFIX.length)}.conf`;
  const [target, text] = [join(tmpfilesDir, installed), read(join(shippedDir, rule), "utf8")];
  const previous = textIfThere(target, read);
  if (onlyChanged && previous === text) return [];
  keepPrevious(target, { previous, next: text }, keepDeps(deps, out));
  write(target, text);
  out(`installed ${installed} (user tmpfiles rule)\n`);
  return [installed];
}

/**
 * WRITTEN, NOT COPIED (#2620): three of the units are rendered from templates, so there is no file to copy, and one path for every unit
 * means the installed bytes are always the ones `unitState` compared. The units are copies and not symlinks, since a symlink would make the CURRENT check unable to fail.
 * @param units the names of the units to write
 * @param deps the shipped and installed directories and the seams the units are written with
 */
function writeShippedUnits(units: string[], deps: ShippedDeps & { installedDir?: string; write?: typeof writeFileSync; out?: (line: string) => void; onlyChanged?: boolean; }): UnitWrites {
  const writes: UnitWrites = { fresh: [], changed: [], before: new Map() };
  for (const unit of units) writeShippedUnit(unit, writes, deps);
  return writes;
}

/**
 * Writes one shipped unit into the installed directory, unless that copy is already current, and records what it replaced.
 * @param unit the unit's file name
 * @param writes the pass's writes, which this one is recorded in
 * @param deps the shipped and installed directories and the seams the unit is written with
 */
function writeShippedUnit(unit: string, writes: UnitWrites, deps: ShippedDeps & { installedDir?: string; write?: typeof writeFileSync; out?: (line: string) => void; onlyChanged?: boolean; }): void {
  const { installedDir = INSTALLED_DIR, read = readFileSync, onlyChanged = false } = deps;
  const text = shippedUnitText(unit, deps);
  if (text === null) throw new Error(`cannot install ${unit}: the shipped copy could not be read`);
  const path = join(installedDir, unit);
  const previous = textIfThere(path, read);
  if (onlyChanged && isUnchangedCopy(path, previous, text)) return;
  recordWrite(writes, unit, previous);
  placeUnit({ unit, path, previous, text }, deps);
}

/**
 * Whether the installed copy needs no write: it is the text already, or a link that a write must not go through.
 * @param path the installed path
 * @param previous the text the unit had, or null when it had none
 * @param text the text it is given
 */
function isUnchangedCopy(path: string, previous: string | null, text: string): boolean {
  return previous === text || isLink(path);
}

/**
 * Records a unit about to be written: a fresh one, or a changed one with the text it had before.
 * @param writes the pass's writes
 * @param unit the unit's file name
 * @param previous the text the unit had, or null when it had none
 */
function recordWrite(writes: UnitWrites, unit: string, previous: string | null): void {
  (previous === null ? writes.fresh : writes.changed).push(unit);
  writes.before.set(unit, previous);
}

/**
 * Writes a unit's text, keeping the copy it replaces, and says so.
 * @param placed the unit, its path, the text it had, and the text it is given
 * @param placed.unit the unit's file name
 * @param placed.path the installed path
 * @param placed.previous the text the unit had, or null when it had none
 * @param placed.text the text it is given
 * @param deps the seams the write is made with
 */
function placeUnit(placed: { unit: string; path: string; previous: string | null; text: string; }, deps: ShippedDeps & { write?: typeof writeFileSync; out?: (line: string) => void; }): void {
  const { unit, path, previous, text } = placed;
  const { write = writeFileSync, out = (line: string) => process.stdout.write(line) } = deps;
  keepPrevious(path, { previous, next: text }, keepDeps(deps, out));
  write(path, text);
  out(`installed ${unit}\n`);
}

/** Whether `path` is a symlink: a unit that is `masked` is one to `/dev/null`, which is somebody's decision, and a write through it would reach the device. */
function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * The project's own units directory a check or an install reads, or `null` when it reads none: a fixture handed its own `shippedDir` and no
 * `projectUnitsDir` (the rule `shippedContext` applies, named once here for #1505).
 * @param [deps] @returns {string | null}
 * @param deps.shippedDir The project's own units directory a check or an install reads, or `null` when it reads none: a fixture handed its own `shippedDir` and no `projectUnitsDir` (the rule `shippedContext` applies, named once here for #1505).
 * @param deps.projectUnitsDir The project's own units directory a check or an install reads, or `null` when it reads none: a fixture handed its own `shippedDir` and no `projectUnitsDir` (the rule `shippedContext` applies, named once here for #1505).
 */
export function projectUnitsDirectoryOf({ shippedDir, projectUnitsDir }: ShippedDeps = {}): string | null {
  if (projectUnitsDir !== undefined) return projectUnitsDir;
  return (shippedDir ?? SHIPPED_DIR) === SHIPPED_DIR ? PROJECT_UNITS_DIR : null;
}
