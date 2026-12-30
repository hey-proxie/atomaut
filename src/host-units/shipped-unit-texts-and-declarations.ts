import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { homeHostConfig, hostConfigPath, readUnitsDeclaration, templateValues } from "../host/host-config.ts";
import { leadsWorkspacesText, LONG_RUNNING_TEMPLATES, renderedName, renderTemplate, TEMPLATE_SUFFIX } from "../host-config/unit-templates.ts";
import { HOME_CHECKOUT, HOME_SETTINGS } from "../project/project-config.ts";
import { hostModeOf } from "./host-mode.ts";
import type { HostModeReading } from "./host-mode.types.ts";
import type { HostRead, RefusalReads, RefusalSeams, ShippedHostScriptsOptions, ShippedUnitsOptions, TemplateRefusal, TemplateRefusalSeams } from "./shipped-unit-texts-and-declarations.types.ts";
import type { ShippedContext, ShippedDependencies } from "./shipped-unit-texts-and-declarations/index.types.ts";
import { installedUnitText, memoized, withTool } from "./shipped-unit-texts-and-declarations/installed-unit-text.ts";
import { declaredProjectKeys, eventsRefusal, exposureProviderOf, exposureRefusal, keyRefusal, modeRefusal } from "./shipped-unit-texts-and-declarations/template-refusal-rules.ts";
import { autoMemorySeatLabels } from "./shipped-unit-texts-and-declarations/unit-seat-labels.ts";

export { shellCommandWords, shellSpawnsGh } from "../lib/text/shell-command-words.ts";
export type { EventsDeclaration, HostConfig, ShippedContext, ShippedDependencies, UnitsDeclaration } from "./shipped-unit-texts-and-declarations/index.types.ts";
export { environmentDeclarations, identityDeclarations } from "./shipped-unit-texts-and-declarations/unit-environment-reading.ts";
export { HOST_DATA_ENTRIES, HOST_OPTIONAL_UNITS, OPTIONAL_UNITS, RETIRED_ENTRIES, TOOL_ENTRIES, TOOL_FOLDERS } from "./shipped-unit-texts-and-declarations/unit-inventory-tables.ts";
export { entriesFromCommand, execCommands, opaqueCommands, packageScripts, programCandidates, RUNS_PACKAGE_SCRIPT, unitEntryPoints } from "./shipped-unit-texts-and-declarations/unit-program-reading.ts";
export { autoMemorySeatLabels, SEAT_KEEPING_AUTO_MEMORY } from "./shipped-unit-texts-and-declarations/unit-seat-labels.ts";
export { HOST_ENV, toolForm } from "./shipped-unit-texts-and-declarations/unit-tool-form.ts";

/**
 * Where the TOOL keeps the units and scripts it ships: the unit templates (each a service and a timer, #2620, child 3f of #69). The `gh` routing wrapper and the scripts that run `gh` (the board-report dispatcher and the
 * two reports' posts) are the GitHub plugin's since A11-160: see {@link PLUGIN_HOST_DIR}.
 */
export const SHIPPED_DIR = fileURLToPath(new URL("../../host/", import.meta.url));

/**
 * Where the GitHub plugin keeps the scripts it ships beside the units (A11-160, step 9): the board dispatcher and the two reports' posts run `gh`, so they are the plugin's, and the units that start them name them there
 * (`ExecStart=/usr/bin/bash plugins/github/host/<script>`). A script is not copied anywhere, as it never was: the tree copy IS the program. The `.service.in` and `.timer.in` of those units stay in {@link SHIPPED_DIR}.
 */
export const PLUGIN_HOST_DIR = fileURLToPath(new URL("../../plugins/github/host/", import.meta.url));

/** The scripts of {@link PLUGIN_HOST_DIR}, by name: the host directory no longer holds them, and `shippedHostScripts` reads both. */
export const PLUGIN_HOST_SCRIPTS: readonly string[] = Object.freeze(["board-report-dispatch.sh", "manager-spend-post.sh", "trace-weekly-post.sh"]);

/**
 * The directory that holds shipped script `name` when the units are read from `directory`: the plugin's for its scripts, `directory` itself for a directory a test stands in for the tool's.
 * @param directory the directory the units are read from
 * @param name the script's file name
 */
export const shippedScriptDirectory = (directory: string, name: string): string => (directory === SHIPPED_DIR && PLUGIN_HOST_SCRIPTS.includes(name) ? PLUGIN_HOST_DIR : directory);

/**
 * The checkout every shipped unit names as its `WorkingDirectory`, so an `ExecStart` path resolves. It is the PROJECT's (`HOME_CHECKOUT`), not
 * the tool's: the units, the `package.json` scripts and the git history it reads all live there, and they are where the tool is installed
 * beside the project it serves only when `$ATOMAUT_HOST` says so (#2879).
 */
export const REPO_ROOT = HOME_CHECKOUT;

/**
 * Where the PROJECT keeps the units that are its own -- a11ign's corpus and fleet clocks -- read beside the tool's, so `host:check`
 * and `host:install` see one set (#2620; ADR 0040, decision 9). They are plain files, named by the project and copied verbatim, and
 * settings files like the rest of `.agent-org/`, so they are under the settings root (HEY-2).
 */
export const PROJECT_UNITS_DIR = join(HOME_SETTINGS, ".agent-org/units");

/**
 * @param unit the installed unit's name
 * @param prefix the project's unit prefix
 */
export const isLongRunning = (unit: string, prefix: string) => LONG_RUNNING_TEMPLATES.some((template) => renderedName(template, prefix) === unit);

/**
 * The units `enable --now` starts: every timer, every socket and every long-running service.
 * @param unit the unit's name
 * @param prefix the project's unit prefix
 */
export const startedByEnable = (unit: string, prefix: string) => unit.endsWith(".timer") || unit.endsWith(".socket") || isLongRunning(unit, prefix);

/** Where a systemd USER unit has to live to be run. */
export const INSTALLED_DIR = `${process.env.HOME ?? ""}/.config/systemd/user`;

export const isUnit = (name: string) => name.endsWith(".service") || name.endsWith(".timer") || name.endsWith(".socket");

/** Where `unit` goes in a removal, lowest first: a timer or a socket goes before the service it would start again. */
export const removalRank = (unit: string): number => (unit.endsWith(".service") ? 1 : 0);

/**
 * The shipped unit names, for a caller holding the whole `deps` bag its own function takes.
 * @param [deps]
 * @param deps.shippedDir the shippedDir
 * @param deps.readDir the readDir
 * @param deps.projectUnitsDir the projectUnitsDir
 * @param deps.units the units
 * @param deps.declaredKeys the declaredKeys
 * @param deps.host the host
 * @param deps.env where the host's mode is read from
 * @param deps.exposureProvider what answers for the host's exposure, which decides whether the tunnel ships
 */
export function shippedUnitNames({ shippedDir: shippedDirectory = SHIPPED_DIR, readDir: readDirectory = readdirSync, projectUnitsDir, units, declaredKeys, host, env, exposureProvider }: ShippedDependencies = {}) {
  return shippedUnits({ directory: shippedDirectory, read: readDirectory, projectUnitsDir, prefix: units?.prefix, declaredKeys, host, env, exposureProvider });
}

/**
 * The unit files this repository ships, sorted so a report reads the same way twice: the tool's (templates listed under the name
 * they install as) and, when there is one, the project's.
 * An `OPTIONAL_UNITS` template is listed only when `declaredKeys` holds its key: the real project's, read on first need, for the real directory,
 * and none for a fixture's, so a test directory is never switched on by a11ign's own declaration.
 * @param options the units' seams
 * @param options.directory the folder that holds the templates, the shipped one by default
 * @param options.read the directory reader
 * @param options.projectUnitsDir the project's units folder, or an empty string for none
 * @param options.prefix the unit prefix
 * @param options.declaredKeys the keys the project declares
 * @param options.host the host this machine is
 * @param options.env the environment, where the host's mode is read from
 * @param options.exposureProvider what answers for the host's exposure
 * @returns the unit names, sorted
 */
export function shippedUnits({ directory = SHIPPED_DIR, read = readdirSync, projectUnitsDir, prefix, declaredKeys, host, env, exposureProvider }: ShippedUnitsOptions = {}): string[] {
  const projectDirectory = projectUnitsDir === undefined ? (directory === SHIPPED_DIR ? PROJECT_UNITS_DIR : null) : (projectUnitsDir === "" ? null : projectUnitsDir);
  const whyNot = templateRefusals(directory, { declaredKeys, host, env, exposureProvider });
  const own = namesIn(directory, read).filter((name) => whyNot(name) === null).flatMap((name) => {
    if (!name.endsWith(TEMPLATE_SUFFIX)) return isUnit(name) ? [name] : [];
    const rendered = renderedName(name, prefix ?? readUnitsDeclaration().prefix);
    return isUnit(rendered) ? [rendered] : [];
  });
  const theirs = projectDirectory === null ? [] : namesIn(projectDirectory, read).filter(isUnit);
  return [...new Set([...own, ...theirs])].toSorted((a, b) => a.localeCompare(b));
}

/**
 * Why this host is not shipped the unit template `name`, or `null` when it is. Four rules, and a template must pass every one that names it: the host's `events` (`HOST_OPTIONAL_UNITS`), the host's
 * exposure (the tunnel's alone, `exposureProviderOf`), the project's declared keys (`OPTIONAL_UNITS`) and the host's mode (`UNIT_MODES`). Each fact is read on first need: the real host's and project's for the real directory (or the `host` and
 * `declaredKeys` handed in), and none for a fixture's, so a test directory is never switched by this machine's own declarations. A fixture with no host has no mode, and no mode refuses nothing.
 * `directory` is the directory the templates are read from; `declaredKeys` and `host` stand in for the two declarations, `env` (bound as `environment`) is where the host's mode and exposure are read from, and `exposureProvider` stands in for the second reading.
 */
export function templateRefusals(directory: string, { declaredKeys, host, env: environment = process.env, exposureProvider = exposureProviderOf }: TemplateRefusalSeams = {}): TemplateRefusal {
  const reads = refusalReads(directory, { declaredKeys, host, env: environment, exposureProvider });
  return (name) => eventsRefusal(name, reads) ?? exposureRefusal(name, reads) ?? keyRefusal(name, reads) ?? modeRefusal(name, reads);
}

/** What the refusals read about the host and the project: each read on first need, and kept for the templates after it. */
/**
 * The reads the refusals make, each on first need: `directory` is where the templates are read from, and `declaredKeys`, `host`, `environment` and `exposureProvider` stand in for the reads of the same names.
 */
function refusalReads(directory: string, { declaredKeys, host, env: environment, exposureProvider }: RefusalSeams): RefusalReads {
  let keys: ReadonlySet<string> | undefined = declaredKeys;
  let hostRead: HostRead | undefined;
  let modeRead: HostModeReading | undefined;
  return {
    env: environment,
    exposureProvider,
    hostOf: () => (hostRead ??= { host: host ?? (directory === SHIPPED_DIR ? homeHostConfig() : undefined) }).host,
    keysOf: () => (keys ??= directory === SHIPPED_DIR ? declaredProjectKeys() : new Set()),
    modeOf: (declared) => (modeRead ??= hostModeOf(declared, { env: environment })),
  };
}

/**
 * @param directory the directory to list
 * @param read the directory reader
 */
export function namesIn(directory: string, read: typeof readdirSync): string[] {
  try {
    return read(directory).map(String);
  } catch {
    return [];
  }
}

/**
 * The unit-name prefix of the project this tool serves: the project's own declaration says it.
 * @param [deps]
 * @param deps.units the units
 */
export function unitPrefix({ units }: ShippedDependencies = {}) {
  return (units ?? readUnitsDeclaration()).prefix;
}

/**
 * Where the workers account lives, from the host's declaration.
 * @param [deps]
 * @param deps.host the host
 */
export function workersDirectory({ host }: ShippedDependencies = {}) {
  return (host ?? homeHostConfig()).gh.workers;
}

/**
 * Where the leads account, its config and its workspace list live.
 * @param [deps]
 * @param deps.host the host
 */
export function leadsDirectory({ host }: ShippedDependencies = {}) {
  return (host ?? homeHostConfig()).gh.leads;
}

/**
 * ONE UNIT'S TEXT AS IT WOULD BE INSTALLED, or null when nothing ships under that name. The tool's own file first (a plain unit, else
 * the template it renders from), then the project's -- so a fixture directory of plain units behaves as it always did and the real
 * three come out RENDERED. NULL AND NOT "" when it is absent: two unreadable files would otherwise compare equal (`textOf`).
 * A template that will not render THROWS; it is a defect in the declaration, and reading it as "absent" would report a shipped unit
 * as never having existed.
 * @param unit the unit's file name
 * @param dependencies the paths, host and environment it is read from
 */
export function shippedUnitText(unit: string, dependencies: ShippedDependencies = {}): string | null {
  const context = shippedContext(dependencies);
  const { toolDir, projectDir, read, values } = context;
  const plain = textOf(join(toolDir, unit), read);
  if (plain !== null) return plain;
  const prefix = values().prefix;
  const shipped = `${unit.slice(prefix.length)}${TEMPLATE_SUFFIX}`;
  const template = unit.startsWith(prefix) ? textOf(join(toolDir, shipped), read) : null;
  if (template === null) return projectDir === null ? null : textOf(join(projectDir, unit), read);
  const rendered = renderTemplate(template, values(), unit);
  return installedUnitText({ shipped, rendered, env: dependencies.env ?? process.env, context });
}

/**
 * @param given the directories, reader, host, units and environment the context is read from
 * @param given.shippedDir the tool's shipped directory
 * @param given.projectUnitsDir the project's own units, or an empty string for none
 * @param given.read the file reader
 * @param given.host the host's declaration
 * @param given.units the project's unit declaration
 * @param given.env the environment
 */
export function shippedContext({ shippedDir: toolDirectory = SHIPPED_DIR, projectUnitsDir, read = readFileSync, host, units, env: environment = process.env }: ShippedDependencies = {}): ShippedContext {
  return {
    toolDir: toolDirectory,
    projectDir: projectUnitsDir === undefined ? (toolDirectory === SHIPPED_DIR ? PROJECT_UNITS_DIR : null) : (projectUnitsDir === "" ? null : projectUnitsDir),
    read,
    host: () => host ?? homeHostConfig(),
    values: memoized(() => withTool(host ?? homeHostConfig(), templateValues(host ?? homeHostConfig(), units ?? readUnitsDeclaration()), environment)),
    hostFile: () => hostConfigPath({ env: environment }),
  };
}

/**
 * A script the tool ships beside its units, as it would be installed. The routing wrapper `gh` is a template UNDER ITS OWN NAME -- the
 * row's Region names `plugins/github/wrapper/gh`, and it is installed as `gh` -- so every script is rendered, and one with no placeholder comes out as it
 * went in. The `claude` wrapper's seat list is the roster's, read here and never typed into the script.
 * @param name the script's file name
 * @param dependencies the paths, host and environment it is rendered from
 */
export function shippedScriptText(name: string, dependencies: ShippedDependencies = {}): string | null {
  const { toolDir, read, values } = shippedContext(dependencies);
  const text = textOf(join(toolDir, name), read);
  if (text === null) return null;
  const seats = name === "claude" ? autoMemorySeatLabels(dependencies) : [];
  return seats === null ? null : renderTemplate(text, { ...values(), seatLabels: seats.join(" ") }, name);
}

/**
 * The rendered text of the leads list `~/leads/workspaces.txt` -- from `host.json`, since the file it used to be shipped as is host data.
 * @param dependencies what the host's leads list is read from
 */
export function leadsListText(dependencies: ShippedDependencies = {}) {
  return leadsWorkspacesText(shippedContext(dependencies).host());
}

/**
 * Where the host keeps its programs on PATH -- `host.json`'s `binDir`. The routing wrapper installs here, and the board dispatch was
 * hand-placed here before this repository shipped it (NOT an install target for the dispatch).
 * @param [deps]
 * @param deps.host the host
 */
export function binDirectory({ host }: ShippedDependencies = {}) {
  return (host ?? homeHostConfig()).binDir;
}

/**
 * The programs this repository ships beside its units, sorted: the host directory's, and (for the tool's own directory) the GitHub plugin's `host/`, where the scripts that run `gh` are (A11-160, step 9).
 *
 * `.sh` AND NOT "everything that is not a unit", so a README in that directory is still not a finding --
 * the property `shippedUnits`'s own test already pins one level up.
 * @param options the directory reader and the plugin's host directory
 * @param options.directory the directory the units are in
 * @param options.read the directory reader
 * @param options.pluginDir the GitHub plugin's host directory, or left out for none
 */
export function shippedHostScripts({ directory = SHIPPED_DIR, read = readdirSync, pluginDir: pluginDirectory = directory === SHIPPED_DIR ? PLUGIN_HOST_DIR : undefined }: ShippedHostScriptsOptions = {}): string[] {
  const scriptsIn = (where: string): string[] => {
    try {
      return read(where).map(String).filter((n) => n.endsWith(".sh"));
    } catch {
      return [];
    }
  };
  return [...new Set([...scriptsIn(directory), ...(pluginDirectory === undefined ? [] : scriptsIn(pluginDirectory))])].toSorted((a, b) => a.localeCompare(b));
}

/**
 * A file's text, or null when it cannot be read -- which is NOT the empty string. Two unreadable files
 * would otherwise compare equal and report a drifted host as current.
 * @param path the file to read
 * @param read the file reader
 */
export function textOf(path: string, read: typeof readFileSync): string | null {
  try {
    return String(read(path));
  } catch {
    return null;
  }
}
