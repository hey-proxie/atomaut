/**
 * Which installed and shipped units would start the tool without `ATOMAUT_HOST`, read as the service manager runs them: the unit's working directory, the variable as it would be set, and the drop-ins it runs with.
 */
import type { UnitReadDeps } from "./unit-install-types.ts";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HOST_ENV, INSTALLED_DIR, shippedContext, runningToolOf, shippedUnitNames, shippedUnitText, textOf, type ShippedDeps, unitPrefix } from "./shipped-unit-texts-and-declarations.ts";
import { type Finding } from "./host-drift-findings-and-notes.ts";

/** The name of a copy the install kept beside a file it replaced. */
const KEPT_COPY = /\.bak-[^/]*$/;

/**
 * The same question asked of what `host:install` is ABOUT TO WRITE: the shipped text, with the drop-ins already on the host (they are not
 * ours to remove, and they are what is left running). Asked before any write, so a refusal leaves the host as it was.
 * @param deps @returns {Finding[]}
 */
export function shippedUnitsWithoutHostVariable(deps: ShippedDeps & { installedDir?: string; }): Finding[] {
  const { installedDir = INSTALLED_DIR, readDir = readdirSync, read = readFileSync } = deps;
  const tools = unitToolDirectories(deps);
  return shippedUnitNames(deps).flatMap((unit) => {
    const text = shippedUnitText(unit, deps);
    return text === null ? [] : unitWithoutHostVariable({ unit, text, dropIns: dropInTexts(installedDir, unit, { readDir, read }), tools });
  });
}

/**
 * The directories a unit of this host runs the tool from, for the `deps` that place the host: where it runs now (`runningToolOf`: the installed `current` link, else host.json's `tool`) and
 * host.json's `tool` itself, which a unit installed before HEY-110 still names. None for a host that names no `tool`, whose units run the project's checkout.
 */
function unitToolDirectories(deps: ShippedDeps): string[] {
  const host = shippedContext(deps).host();
  if (host.tool === undefined) return [];
  return [...new Set([runningToolOf(host, deps.env ?? process.env), host.tool])].filter((dir): dir is string => dir !== undefined);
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
function unitWithoutHostVariable({ unit, text, dropIns, tools }: { unit: string; text: string; dropIns: string[]; tools: string[]; }): Finding[] {
  const tool = workingDirectoryOf(text);
  if (tool === null || !tools.includes(tool)) return [];
  if (hostVariableAsRun([text, ...dropIns]) !== null) return [];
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
export function workingDirectoryOf(unitText: string): string | null {
  const matches = [...String(unitText ?? "").matchAll(/^WorkingDirectory=(.*)$/gm)]
    .map((m) => m[1].trim().replace(/^-/, "").trim());
  const last = matches.length === 0 ? null : matches[matches.length - 1];
  return last === null || last === "" ? null : last;
}

/**
 * The value `ATOMAUT_HOST` has when a service manager starts the unit, or `null` when it has none: the unit's own `Environment=` lines
 * and then its drop-ins', IN ORDER, because that is the order systemd applies them. LAST WINS for a repeated variable, and a bare
 * `Environment=` RESETS the list, both systemd's rules and not ours. An EMPTY value is `null` too: `resolveHomeCheckout` reads empty as
 * unset, so a unit that starts the tool with `ATOMAUT_HOST=` starts it the way an unset one does.
 * @param texts the unit file, then each `<unit>.d/*.conf` in name order @returns {string | null}
 */
export function hostVariableAsRun(texts: string[]): string | null {
  let value: string | null = null;
  for (const line of texts.flatMap((text) => text.split("\n"))) {
    value = hostVariableAfter(line, value);
  }
  return value;
}

/**
 * The variable after one line of a unit or of a drop-in: a line that is no `Environment=` leaves it as it was, and a bare `Environment=` resets it.
 * @param line one line of the unit or of a drop-in
 * @param before the value before the line
 */
function hostVariableAfter(line: string, before: string | null): string | null {
  const set = /^\s*Environment=(.*)$/.exec(line);
  if (set === null) return before;
  if (set[1].trim() === "") return null;
  return hostVariableSetBy(set[1], before);
}

/**
 * The variable after the assignments of one `Environment=` line, read in order.
 * @param assignments what one `Environment=` line sets
 * @param before the value before the line
 */
function hostVariableSetBy(assignments: string, before: string | null): string | null {
  let value = before;
  [...assignments.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].forEach(([, quoted, single, bare]) => {
    const assignment = quoted ?? single ?? bare;
    if (assignment.startsWith(`${HOST_ENV}=`)) value = assignment.slice(HOST_ENV.length + 1) || null;
  });
  return value;
}

/**
 * THE DROP-INS A UNIT RUNS WITH, which the chairman's own hand fix lives in (`a11ign-work-tick.service.d/agent-org-host.conf`): a check that read
 * only the unit file would refuse the one host that works. An absent directory is no drop-ins; an unreadable one is not guessed at.
 * @param installedDir the directory the installed units are in
 * @param unit the unit's file name
 * @param given the seams that list and read the drop-ins
 * @param given.readDir lists the drop-in directory
 * @param given.read reads each drop-in
 * @returns the text of each drop-in, in name order
 */
function dropInTexts(installedDir: string, unit: string, { readDir, read }: { readDir: typeof readdirSync; read: typeof readFileSync; }): string[] {
  const dir = join(installedDir, `${unit}.d`);
  const names = dropInNames(dir, readDir);
  return names.filter((name) => name.endsWith(".conf")).sort().flatMap((name) => textOf(join(dir, name), read) ?? []);
}

/**
 * The names in a drop-in directory, or none when it cannot be listed.
 * @param dir the drop-in directory of a unit
 * @param readDir lists the directory
 */
function dropInNames(dir: string, readDir: typeof readdirSync): string[] {
  try {
    return (readDir(dir) as string[]).map(String);
  } catch {
    return [];
  }
}

/**
 * Every INSTALLED unit that would start without `ATOMAUT_HOST`, read as the service manager would run it (#3039). An unreadable unit is
 * `unitDrift`'s finding and is skipped here, and a host that names no `tool` has no unit this applies to.
 * @param [deps] @returns {Finding[]}
 */
export function unitsWithoutHostEnv(deps: ShippedDeps & { installedDir?: string; } = {}): Finding[] {
  const { installedDir = INSTALLED_DIR, readDir = readdirSync, read = readFileSync } = deps;
  const tools = unitToolDirectories(deps);
  return installedOrgUnits(installedDir, readDir, unitPrefix(deps)).flatMap((unit) => {
    const text = textOf(join(installedDir, unit), read);
    return text === null ? [] : unitWithoutHostVariable({ unit, text, dropIns: dropInTexts(installedDir, unit, { readDir, read }), tools });
  });
}

/**
 * Units the project's prefix says are ours. The host runs others; those are not ours to have an opinion about.
 * A copy the install kept is not an installed unit: systemd ignores it, and read as one it would be a finding no install could clear.
 * A directory that is absent or cannot be read holds no units here, and is not a clean host, since `hostUnitDrift`'s gate has already answered for a machine with no systemd.
 * @param dir the directory the installed units are in
 * @param readDir lists that directory
 * @param prefix the project's unit prefix
 * @returns the names of the project's installed units
 */
export function installedOrgUnits(dir: string, readDir: typeof readdirSync, prefix: string): string[] {
  try {
    return (readDir(dir) as string[])
      .map(String).filter((n) => n.startsWith(prefix) && !KEPT_COPY.test(n));
  } catch {
    return [];
  }
}

/** The installed units of the project's prefix that can be read, under `installedDir` of `deps`, with their text. */
export function installedUnitTexts(deps: UnitReadDeps): { name: string; text: string }[] {
  const { installedDir = INSTALLED_DIR, readDir = readdirSync, read = readFileSync } = deps;
  return installedOrgUnits(installedDir, readDir, unitPrefix(deps)).flatMap((name) => {
    const text = textOf(join(installedDir, name), read);
    return text === null ? [] : [{ name, text }];
  });
}
