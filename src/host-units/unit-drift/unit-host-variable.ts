/**
 * Which installed and shipped units would start the tool without `ATOMAUT_HOST`, read as the service manager runs them: the unit's working directory, the variable as it would be set, and the drop-ins it runs with.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Finding } from "../host-drift-findings-and-notes/index.types.ts";
import { HOST_ENV, INSTALLED_DIR, shippedContext, type ShippedDependencies, shippedUnitNames, shippedUnitText, textOf, unitPrefix } from "../shipped-unit-texts-and-declarations.ts";
import { runningToolOf } from "../shipped-unit-texts-and-declarations/installed-unit-text.ts";
import type { UnitReadDependencies } from "../unit-install/unit-install-types.types.ts";
import { hostVariableAsRun } from "./host-variable-as-run.ts";
import type { DropInSeams, HostVariableSeams, NamedUnitText, UnitHostVariableCheck } from "./unit-host-variable.types.ts";

export { hostVariableAsRun } from "./host-variable-as-run.ts";

/** The name of a copy the install kept beside a file it replaced. */
const KEPT_COPY = /\.bak-[^/]*$/;

/**
 * The same question asked of what `host:install` is ABOUT TO WRITE: the shipped text, with the drop-ins already on the host (they are not
 * ours to remove, and they are what is left running). Asked before any write, so a refusal leaves the host as it was.
 * @param dependencies the shipped and installed directories and the seams they are read with
 * @returns the findings
 */
export function shippedUnitsWithoutHostVariable(dependencies: HostVariableSeams): Finding[] {
  const { installedDir: installedDirectory = INSTALLED_DIR, readDir: readDirectory = readdirSync, read = readFileSync } = dependencies;
  const tools = unitToolDirectories(dependencies);
  return shippedUnitNames(dependencies).flatMap((unit) => {
    const text = shippedUnitText(unit, dependencies);
    return text === null ? [] : unitWithoutHostVariable({ unit, text, dropIns: dropInTexts(installedDirectory, unit, { readDir: readDirectory, read }), tools });
  });
}

/**
 * The directories a unit of this host runs the tool from, for the `dependencies` that place the host: where it runs now (`runningToolOf`: the installed `current` link, else host.json's `tool`) and
 * host.json's `tool` itself, which a unit installed before HEY-110 still names. None for a host that names no `tool`, whose units run the project's checkout.
 */
function unitToolDirectories(dependencies: ShippedDependencies): string[] {
  const host = shippedContext(dependencies).host();
  if (host.tool === undefined) return [];
  return [...new Set([runningToolOf(host, dependencies.env ?? process.env), host.tool])].filter((directory): directory is string => directory !== undefined);
}

/**
 * #3039: A UNIT THAT WOULD START THE TOOL WITHOUT SAYING WHICH PROJECT IT SERVES. A unit whose `WorkingDirectory` is the declared `tool`
 * checkout runs the tool outside the monorepo layout, where `resolveHomeCheckout` REFUSES an unset `ATOMAUT_HOST` by name -- every tick
 * of it, from the first, as the 63 on 2026-10-02 were. `host:check` said only `STALE` of that unit and never asked "would this start?".
 * The question is asked of the unit AS IT WOULD RUN (`hostVariableAsRun`), and a unit whose working directory is anything else is not
 * this check's: the monorepo form resolves its project from the tree it sits in.
 * `tools` are the directories that count as the tool (`unitToolDirectories`): the installed `current` link is one, so a unit that runs the installed release is still covered (HEY-110).
 * @param given the unit, its text, its drop-ins and the tool's directories
 * @param given.unit the unit's file name
 * @param given.text the unit file's text
 * @param given.dropIns the text of each drop-in the unit runs with
 * @param given.tools the directories that count as the tool (`unitToolDirectories`): the installed `current` link is one, so a unit that runs the installed release is still covered
 */
function unitWithoutHostVariable({ unit, text, dropIns, tools }: UnitHostVariableCheck): Finding[] {
  const tool = workingDirectoryOf(text);
  if (tool === null || !tools.includes(tool) || (hostVariableAsRun([text, ...dropIns]) !== null)) return [];
  return [{ unit, problem: `WOULD NOT START: ${HOST_ENV} IS UNSET`,
    detail: `${unit} runs from the tool (${tool}) with no ${HOST_ENV} in its Environment= lines or in ${unit}.d/*.conf, so the tool `
      + `refuses to resolve its project and exits on every start. Add Environment=${HOST_ENV}=<checkout>/.agent-org/host.json to the unit `
      + `(\`host:install\` renders it from host.json's \`tool\`) or to ${unit}.d/*.conf.` }];
}

/**
 * The directory a relative `ExecStart` resolves against, or `null` when the unit declares none.
 *
 * LAST WINS, which is systemd's own rule for a repeated directive rather than a preference of ours: a
 * later `WorkingDirectory=` overrides an earlier one, and an EMPTY one resets it to the default, which
 * is a unit that declares no base directory and so is skipped. A first-match read would check a path
 * against a directory the service manager has already discarded.
 * @param unitText @returns {string | null}
 */
export function workingDirectoryOf(unitText: string | null): string | null {
  if (unitText === null) return null;
  const matches = unitText.matchAll(/^WorkingDirectory=(.*)$/gm)
    .map((m) => m[1].trim().replace(/^-/, "").trim()).toArray();
  const last = matches.at(-1) ?? null;
  return last === null || last === "" ? null : last;
}

/**
 * THE DROP-INS A UNIT RUNS WITH, which the chairman's own hand fix lives in (`a11ign-work-tick.service.d/agent-org-host.conf`): a check that read
 * only the unit file would refuse the one host that works. An absent directory is no drop-ins; an unreadable one is not guessed at.
 * @param installedDirectory the directory the installed units are in
 * @param unit the unit's file name
 * @param given the seams that list and read the drop-ins
 * @param given.readDir lists the drop-in directory
 * @param given.read reads each drop-in
 * @returns the text of each drop-in, in name order
 */
function dropInTexts(installedDirectory: string, unit: string, { readDir, read }: DropInSeams): string[] {
  const directory = join(installedDirectory, `${unit}.d`);
  const names = dropInNames(directory, readDir);
  return names.filter((name) => name.endsWith(".conf")).toSorted((a, b) => a.localeCompare(b)).flatMap((name) => textOf(join(directory, name), read) ?? []);
}

/**
 * The names in a drop-in directory, or none when it cannot be listed.
 * @param directory the drop-in directory of a unit
 * @param readDirectory lists the directory
 */
function dropInNames(directory: string, readDirectory: typeof readdirSync): string[] {
  try {
    return (readDirectory(directory) as string[]).map(String);
  } catch {
    return [];
  }
}

/**
 * Every INSTALLED unit that would start without `ATOMAUT_HOST`, read as the service manager would run it (#3039). An unreadable unit is
 * `unitDrift`'s finding and is skipped here, and a host that names no `tool` has no unit this applies to.
 * @param [dependencies] @returns {Finding[]}
 */
export function unitsWithoutHostEnvironment(dependencies: HostVariableSeams = {}): Finding[] {
  const { installedDir: installedDirectory = INSTALLED_DIR, readDir: readDirectory = readdirSync, read = readFileSync } = dependencies;
  const tools = unitToolDirectories(dependencies);
  return installedOrgUnits(installedDirectory, readDirectory, unitPrefix(dependencies)).flatMap((unit) => {
    const text = textOf(join(installedDirectory, unit), read);
    return text === null ? [] : unitWithoutHostVariable({ unit, text, dropIns: dropInTexts(installedDirectory, unit, { readDir: readDirectory, read }), tools });
  });
}

/**
 * Units the project's prefix says are ours. The host runs others; those are not ours to have an opinion about.
 * A copy the install kept is not an installed unit: systemd ignores it, and read as one it would be a finding no install could clear.
 * A directory that is absent or cannot be read holds no units here, and is not a clean host, since `hostUnitDrift`'s gate has already answered for a machine with no systemd.
 * @param directory the directory the installed units are in
 * @param readDirectory lists that directory
 * @param prefix the project's unit prefix
 * @returns the names of the project's installed units
 */
export function installedOrgUnits(directory: string, readDirectory: typeof readdirSync, prefix: string): string[] {
  try {
    return (readDirectory(directory) as string[])
      .map(String).filter((n) => n.startsWith(prefix) && !KEPT_COPY.test(n));
  } catch {
    return [];
  }
}

/**
 * The installed units of the project's prefix that can be read, under `installedDir` of `dependencies`, with their text.
 * @param dependencies the installed directory, the reads, and the host the prefix is found by
 * @returns the name and text of each unit that could be read
 */
export function installedUnitTexts(dependencies: UnitReadDependencies): NamedUnitText[] {
  const { installedDir: installedDirectory = INSTALLED_DIR, readDir: readDirectory = readdirSync, read = readFileSync } = dependencies;
  const named = installedOrgUnits(installedDirectory, readDirectory, unitPrefix(dependencies)).map((name) => ({ name, text: textOf(join(installedDirectory, name), read) }));
  return named.filter((unit): unit is NamedUnitText => unit.text !== null);
}
