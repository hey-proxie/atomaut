/**
 * Writing the shipped units and tmpfiles rules into the host: the refusals an install makes before it writes, the classification of the entries the directories hold, and the project's own units directory.
 */
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readUnitsDeclaration } from "../../host/host-config.ts";
import { TEMPLATE_SUFFIX } from "../../host-config/unit-templates.ts";
import type { Finding } from "../host-drift-findings-and-notes/index.types.ts";
import { keepPrevious, textIfThere } from "../keep-previous.ts";
import type { KeepDependencies } from "../keep-previous.types.ts";
import { HOST_DATA_ENTRIES, INSTALLED_DIR, namesIn, PROJECT_UNITS_DIR, SHIPPED_DIR, shippedContext, type ShippedDependencies, shippedUnitNames, shippedUnitText, TOOL_ENTRIES, TOOL_FOLDERS } from "../shipped-unit-texts-and-declarations.ts";
import { shippedUnitsWithoutHostVariable } from "../unit-drift/unit-host-variable.ts";
import type { UnitsInstallDependencies, UnitWrites } from "./unit-install-types.types.ts";
import type { KeepDependencyInput, LineWriter, PlacedUnit, PlaceUnitDependencies, TmpfilesDependencies, UnclassifiedDependencies, UnitWritesDependencies, WriteAllOptions, WriteAllResult } from "./unit-writes.types.ts";

/** Where `systemd-tmpfiles --user` reads its rules from, and where the `tmp-ageout` pair names the one shipped rule it runs (HEY-478). */
export const USER_TMPFILES_DIR = `${process.env.HOME ?? ""}/.config/user-tmpfiles.d`;

/** The shipped `*.tmpfiles.conf.in` files: the name without that suffix is the name the rule is installed under, as `<name>.conf`. */
const TMPFILES_SUFFIX = `.tmpfiles.conf${TEMPLATE_SUFFIX}`;

/**
 * What {@link keepPrevious} needs of an install's own seams: it reads, lists and writes where the install does, and says its lines where the install says its own.
 * @param dependencies the install's seams
 * @param dependencies.read reads where the install does
 * @param dependencies.readDir lists where the install does
 * @param dependencies.write writes where the install does
 * @param out where the install says its lines
 */
const keepDependencies = (dependencies: KeepDependencyInput, out: LineWriter): KeepDependencies =>
  ({ read: dependencies.read, readDir: dependencies.readDir, write: dependencies.write, out: (line) => out(`${line}\n`) });

/**
 * Refuse what may not be installed, then write the units and the tmpfiles rules: every one, or only those that differ. The step both installs share.
 * `readDir` IS INJECTED THROUGH TO BOTH DISCOVERIES (the orphan lookup of `hostUnitsInstall` too): a hard-wired `readdirSync` once left the removal path unreachable by a test, so deleting
 * the ENTIRE removal loop killed zero tests -- found by mutating it.
 * @param dependencies the seams the units are installed with
 * @param given the seam the pass is asked with
 * @param given.onlyChanged when set, writes only the units that differ
 */
export function writeAllShippedUnits(dependencies: UnitsInstallDependencies, { onlyChanged }: WriteAllOptions): WriteAllResult {
  const { installedDir: installedDirectory = INSTALLED_DIR, mkdir = mkdirSync } = dependencies;
  refuseUnclassified(dependencies);
  refuseUnitsWithoutHostVariable(dependencies);
  const units = shippedUnitNames(dependencies);
  mkdir(installedDirectory, { recursive: true });
  const writes = writeShippedUnits(units, { ...dependencies, onlyChanged });
  installTmpfiles({ ...dependencies, onlyChanged });
  return { units, writes };
}

/**
 * An install REFUSES while an entry is classified nowhere: it would copy whatever a glob matched.
 * @param dependencies the seams the classification is asked with
 */
function refuseUnclassified(dependencies: Parameters<typeof unclassifiedInLiveTree>[0]) {
  const refused = unclassifiedInLiveTree(dependencies);
  if (refused.length === 0) return;
  throw new Error(`cannot install: ${refused.map((f) => `${f.unit}: ${f.problem}`).join("; ")} -- ${refused[0].detail}`);
}

/**
 * The classification, asked of the LIVE trees, or of a fixture whose caller HANDS the project's declaration (`units`): a test's own
 * directory of stand-in units is not a place `TOOL_ENTRIES` has an opinion about unless it says whose partition to read it against.
 * @param dependencies the seams, and an optional `units` declaration the classification is read against
 */
export function unclassifiedInLiveTree(dependencies: UnclassifiedDependencies) {
  return dependencies.shippedDir === undefined || dependencies.units !== undefined ? unclassifiedEntries(dependencies) : [];
}

/**
 * #2620: THE EIGHTEENTH ENTRY. Every file in the tool's host directory must be one the tool records (`TOOL_ENTRIES`), and every unit in
 * the project's directory one its declaration lists (`units.own`); a file that is neither is REFUSED, named, rather than adopted by
 * whichever glob it happens to match -- `shippedUnits` matches on a suffix, so a stray `.service` would otherwise be installed as the
 * tool's or the project's on nothing but its extension. `gh-leads-workspaces.txt` is refused too, saying where it went.
 * @param dependencies the seams, and an optional `units` declaration
 */
export function unclassifiedEntries(dependencies: UnclassifiedDependencies = {}): Finding[] {
  const { shippedDir: shippedDirectory = SHIPPED_DIR, readDir: readDirectory = readdirSync, units } = dependencies;
  const { projectDir: projectDirectory } = shippedContext(dependencies);
  const own = new Set((units ?? readUnitsDeclaration()).own);
  return [...strayEntries(shippedDirectory, readDirectory), ...foreignEntries(projectDirectory, readDirectory, own)];
}

/**
 * The entries of the shipped directory that the tool classifies nowhere: not one of `TOOL_ENTRIES` or `TOOL_FOLDERS`.
 * @param shippedDirectory the directory the units are shipped from
 * @param readDirectory lists the directory
 */
function strayEntries(shippedDirectory: string, readDirectory: typeof readdirSync): Finding[] {
  const tool = new Set([...TOOL_ENTRIES, ...TOOL_FOLDERS]);
  return namesIn(shippedDirectory, readDirectory).filter((name) => !tool.has(name)).map((name) => ({
    unit: name, problem: "UNCLASSIFIED ENTRY",
    detail: Object.hasOwn(HOST_DATA_ENTRIES, name)
      ? `${name} is host data now: it is \`${HOST_DATA_ENTRIES[name]}\` in host.json, and is rendered rather than shipped`
      : `${shippedDirectory} holds ${name}, which is not one of the tool's ${TOOL_ENTRIES.length} entries. Add it to TOOL_ENTRIES in `
        + "unit-inventory-tables.ts if it is the tool's, or move it to the project's `.agent-org/units/` and list it in `units.own`",
  }));
}

/**
 * The entries of the project's units directory that its declaration does not list in `units.own`.
 * @param projectDirectory the project's units directory, or null when the run reads none
 * @param readDirectory lists the directory
 * @param own the units the declaration lists
 */
function foreignEntries(projectDirectory: string | null, readDirectory: typeof readdirSync, own: Set<string>): Finding[] {
  if (projectDirectory === null) return [];
  return namesIn(projectDirectory, readDirectory).filter((name) => !own.has(name)).map((name) => ({
    unit: name, problem: "UNCLASSIFIED ENTRY",
    detail: `${projectDirectory} holds ${name}, which the project's declaration does not list in \`units.own\`. List it there, or remove it`,
  }));
}

/**
 * An install REFUSES a unit that would start without `ATOMAUT_HOST` (#3039), before anything is written.
 * @param dependencies the seams the units are read with
 */
function refuseUnitsWithoutHostVariable(dependencies: Parameters<typeof shippedUnitsWithoutHostVariable>[0]) {
  const refused = shippedUnitsWithoutHostVariable(dependencies);
  if (refused.length === 0) return;
  throw new Error(`cannot install: ${refused.map((f) => `${f.unit}: ${f.problem}`).join("; ")} -- ${refused[0].detail}`);
}

/**
 * Copies each shipped tmpfiles rule into the user's rule directory (a11ign/a11ign#3849). VERBATIM, never rendered: the rule says `%h`, which
 * systemd expands, so there is no host value to fill in and the installed bytes are the shipped bytes. Idempotent, like the units beside it.
 * @param dependencies the shipped directory, the rules' directory and the seams the copies are made with
 * @returns the rule files it wrote
 */
export function installTmpfiles(dependencies: TmpfilesDependencies = {}): string[] {
  const { shippedDir: shippedDirectory = SHIPPED_DIR, readDir: readDirectory = readdirSync, tmpfilesDir: tmpfilesDirectory = USER_TMPFILES_DIR, mkdir = mkdirSync } = dependencies;
  const rules = namesIn(shippedDirectory, readDirectory).filter((name) => name.endsWith(TMPFILES_SUFFIX));
  if (rules.length > 0) mkdir(tmpfilesDirectory, { recursive: true });
  return rules.flatMap((rule) => installTmpfilesRule(rule, dependencies));
}

/**
 * Copies one shipped tmpfiles rule into the user's rule directory, verbatim, unless the same text is there already.
 * @param rule the rule's file name in the shipped directory
 * @param dependencies the shipped and rules directories, and the seams the copy is made with
 */
function installTmpfilesRule(rule: string, dependencies: TmpfilesDependencies): string[] {
  const { shippedDir: shippedDirectory = SHIPPED_DIR, tmpfilesDir: tmpfilesDirectory = USER_TMPFILES_DIR, write = writeFileSync, read = readFileSync, out = (text) => process.stdout.write(text), onlyChanged = false } = dependencies;
  const installed = `${rule.slice(0, -TMPFILES_SUFFIX.length)}.conf`;
  const [target, text] = [join(tmpfilesDirectory, installed), read(join(shippedDirectory, rule), "utf8")];
  const previous = textIfThere(target, read);
  if (onlyChanged && previous === text) return [];
  keepPrevious(target, { previous, next: text }, keepDependencies(dependencies, out));
  write(target, text);
  out(`installed ${installed} (user tmpfiles rule)\n`);
  return [installed];
}

/**
 * WRITTEN, NOT COPIED (#2620): three of the units are rendered from templates, so there is no file to copy, and one path for every unit
 * means the installed bytes are always the ones `unitState` compared. The units are copies and not symlinks, since a symlink would make the CURRENT check unable to fail.
 * @param units the names of the units to write
 * @param dependencies the shipped and installed directories and the seams the units are written with
 */
function writeShippedUnits(units: string[], dependencies: UnitWritesDependencies): UnitWrites {
  const writes: UnitWrites = { fresh: [], changed: [], before: new Map() };
  for (const unit of units) writeShippedUnit(unit, writes, dependencies);
  return writes;
}

/**
 * Writes one shipped unit into the installed directory, unless that copy is already current, and records what it replaced.
 * @param unit the unit's file name
 * @param writes the pass's writes, which this one is recorded in
 * @param dependencies the shipped and installed directories and the seams the unit is written with
 */
function writeShippedUnit(unit: string, writes: UnitWrites, dependencies: UnitWritesDependencies): void {
  const { installedDir: installedDirectory = INSTALLED_DIR, read = readFileSync, onlyChanged = false } = dependencies;
  const text = shippedUnitText(unit, dependencies);
  if (text === null) throw new Error(`cannot install ${unit}: the shipped copy could not be read`);
  const path = join(installedDirectory, unit);
  const previous = textIfThere(path, read);
  if (onlyChanged && isUnchangedCopy(path, previous, text)) return;
  recordWrite(writes, unit, previous);
  placeUnit({ unit, path, previous, text }, dependencies);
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
 * @param dependencies the seams the write is made with
 */
function placeUnit(placed: PlacedUnit, dependencies: PlaceUnitDependencies): void {
  const { unit, path, previous, text } = placed;
  const { write = writeFileSync, out = (line: string) => process.stdout.write(line) } = dependencies;
  keepPrevious(path, { previous, next: text }, keepDependencies(dependencies, out));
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
 * @param [dependencies] @returns {string | null}
 * @param dependencies.shippedDir The project's own units directory a check or an install reads, or `null` when it reads none: a fixture handed its own `shippedDir` and no `projectUnitsDir` (the rule `shippedContext` applies, named once here for #1505).
 * @param dependencies.projectUnitsDir The project's own units directory a check or an install reads, or an empty string when it reads none: a fixture handed its own `shippedDir` and no `projectUnitsDir` (the rule `shippedContext` applies, named once here for #1505).
 */
export function projectUnitsDirectoryOf({ shippedDir: shippedDirectory, projectUnitsDir }: ShippedDependencies = {}): string | null {
  if (projectUnitsDir !== undefined) return projectUnitsDir === "" ? null : projectUnitsDir;
  return (shippedDirectory ?? SHIPPED_DIR) === SHIPPED_DIR ? PROJECT_UNITS_DIR : null;
}
