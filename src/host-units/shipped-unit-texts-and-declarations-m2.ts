/**
 * Split out of `src/host-units/shipped-unit-texts-and-declarations.ts` so every part stays within 500 lines (max-lines burndown, module 48 declarations).,Moved: BeforeTick, EventsDeclaration, HOST_DATA_ENTRIES, HOST_ENV, HOST_OPTIONAL_UNITS, IDENTITY_ENV, INSTALLED_DIR, PLUGIN_HOST_DIR, PROJECT_UNITS_DIR, REPO_SLUG, RUNS_PACKAGE_SCRIPT, SEAT_KEEPING_AUTO_MEMORY, SEAT_LABEL, ShippedDeps, TOOL_COMMAND_WORD, TOOL_UPDATE_EXEC, UnitsDeclaration, WORK_TICK_INSTALLED_NOTE, WORK_TICK_TEMPLATE, WORK_TICK_UPDATE_STEP, autoMemorySeatLabels, beforeTickCommand, beforeTicksOf, binDirectory, declaredAfter, isLongRunning, isUnit, leadsDirectory, liveSeatLabels, namesToolCommand, namingHostFile, readProjectRepo, runningToolOf, runsInstalledRelease, seatLabelsIn, shippedContext, shippedHostScripts, shippedScriptDir, shippedUnitNames, shippedUnitText, shippedUnits, startedByEnable, toolForm, unitPrefix, withTool, withoutWorkTickUpdate, workTickToolForm, workersDirectory. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMMANDS, FIXED_ARGS } from "../commands.ts";
import { HOME_SETTINGS, PROJECT_DECLARATION_PATH } from "../project-config.ts";
import { agentOrgHome } from "../install/paths.ts";
import { installedToolLink, toolDir } from "../install/tool-versions.ts";
import {
  HostConfigRefusal, LONG_RUNNING_TEMPLATES, TEMPLATE_SUFFIX, homeHostConfig, hostConfigPath,
  primarySettingsOf, settingsOf, readBeforeTick, readUnitsDeclaration, renderTemplate,
  renderedName, templateValues,
} from "../host-config.ts";
import {
  GH_REPO_ENV, OPTIONAL_UNITS, OTHER_TOOL_FORMS, PLUGIN_HOST_SCRIPTS, SHIPPED_DIR, commandWords,
  declaredProjectKeys, namesIn, replaceOnce, rosterFileOf, textOf,
} from "./shipped-unit-texts-and-declarations-m1.ts";
import type { HostConfig } from "./shipped-unit-texts-and-declarations-m1.ts";

/**
 * Where the GitHub plugin keeps the scripts it ships beside the units (A11-160, step 9): the board dispatcher and the two reports' posts run `gh`, so they are the plugin's, and the units that start them name them there
 * (`ExecStart=/usr/bin/bash plugins/github/host/<script>`). A script is not copied anywhere, as it never was: the tree copy IS the program. The `.service.in` and `.timer.in` of those units stay in {@link SHIPPED_DIR}.
 */
export const PLUGIN_HOST_DIR = fileURLToPath(new URL("../../plugins/github/host/", import.meta.url));

/** The directory that holds shipped script `name` when the units are read from `dir`: the plugin's for its scripts, `dir` itself for a directory a test stands in for the tool's. */
export const shippedScriptDir = (dir: string, name: string): string => (dir === SHIPPED_DIR && PLUGIN_HOST_SCRIPTS.includes(name) ? PLUGIN_HOST_DIR : dir);

/**
 * Where the PROJECT keeps the units that are its own -- a11ign's corpus and fleet clocks -- read beside the tool's, so `host:check`
 * and `host:install` see one set (#2620; ADR 0040, decision 9). They are plain files, named by the project and copied verbatim, and
 * settings files like the rest of `.agent-org/`, so they are under the settings root (HEY-2).
 */
export const PROJECT_UNITS_DIR = join(HOME_SETTINGS, ".agent-org/units");

/**
 * TEMPLATES THAT SHIP ONLY FOR A HOST THAT ASKS FOR THEM (agent-org#980): template -> a predicate over the host declaration's `events`. `OPTIONAL_UNITS` keys on the PROJECT's
 * `project.json`, which is the wrong file for a fact about the HOST (a project is served by many hosts, and a host by many projects). Read by `shippedUnits` the same way: when the
 * predicate says no, the unit is not in `shippedUnits`, `host:check` neither lists nor misses it, `host:install` does not write it, and an installed copy is an orphan the install
 * removes. A host with no `events` block is `poll`, the default, so the off switch is one line, `"source": "poll"`, and `host:install`.
 */
export const HOST_OPTIONAL_UNITS = (Object.freeze({
  "event-receiver.service.in": (events: Readonly<EventsDeclaration> | undefined) => events?.source === "webhook" || events?.tunnel === "tailscale-funnel",
  // a11ign/a11ign#5197: the funnel unit, on the one word that opens it. `none`, or no `events` block, ships nothing and the install removes an installed copy.
  "event-tunnel.service.in": (events: Readonly<EventsDeclaration> | undefined) => events?.tunnel === "tailscale-funnel",
}) as Readonly<Record<string, (events: Readonly<EventsDeclaration> | undefined) => boolean>>);

/** The units `enable --now` starts: every timer, and every long-running service. @param {string} unit @param {string} prefix */
export const startedByEnable = (unit: string, prefix: string) => unit.endsWith(".timer") || isLongRunning(unit, prefix);

/** @param unit an installed unit name @param {string} prefix the project's unit prefix */
export const isLongRunning = (unit: string, prefix: string) => LONG_RUNNING_TEMPLATES.some((template) => renderedName(template, prefix) === unit);

/** The host-data entry that is no longer a file, and where its content lives now. */
export const HOST_DATA_ENTRIES = (Object.freeze({ "gh-leads-workspaces.txt": "gh.leadsWorkspaces" }) as Readonly<Record<string, string>>);

/** Where a systemd USER unit has to live to be run. */
export const INSTALLED_DIR = `${process.env.HOME ?? ""}/.config/systemd/user`;

export type UnitsDeclaration = import("../host-config.ts").UnitsDeclaration;

export type EventsDeclaration = import("../host-config.ts").EventsDeclaration;

/**
 * `declaredKeys` stands in for the project's top-level keys, which decide `OPTIONAL_UNITS`; a fixture directory declares none. `projectUnitsDir` is the project's own units: the real one when `shippedDir` is left to default, and NONE when a test hands its own `shippedDir`, so a fixture directory is never silently joined by a11ign's eight units. `host` and `units` stand in for the two declarations a template is rendered from. `env` is where `@@tool@@` looks for the installed tool (`ATOMAUT_HOME`): the process's own when left out.
 */
export type ShippedDeps = { shippedDir?: string, projectUnitsDir?: string | null, readDir?: typeof readdirSync, read?: typeof readFileSync, host?: HostConfig, units?: UnitsDeclaration, declaredKeys?: ReadonlySet<string>, projectRoot?: string, env?: NodeJS.ProcessEnv };

export type BeforeTick = { checkout: string, command: string };

/** How a `beforeTick` names one of the TOOL's own commands (`bin.ts`'s table) instead of a program of the project's. */
const TOOL_COMMAND_WORD = "atomaut";

/** The template whose three lines change when `host.json` names a `tool` (ADR 0040, decision 3; #2793). */
const WORK_TICK_TEMPLATE = "work-tick.service.in";

/** The tool checkout's own update command, run from its `WorkingDirectory`: the analogue of `pnpm run primary:update`. */
export const TOOL_UPDATE_EXEC = "%h/.local/bin/node --import=./src/lib/crash-exit.ts src/update-tool.ts";

/** The variable a tool run from its own checkout reads to find the host's declaration, and from it the project (`project-config.ts`'s `HOST_ENV`). */
export const HOST_ENV = "ATOMAUT_HOST";

const REPO_SLUG = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/**
 * The shipped unit names, for a caller holding the whole `deps` bag its own function takes.
 * @param [deps]
 * @param deps.shippedDir the shippedDir
 * @param deps.readDir the readDir
 * @param deps.projectUnitsDir the projectUnitsDir
 * @param deps.units the units
 * @param deps.declaredKeys the declaredKeys
 * @param deps.host the host
 */
export function shippedUnitNames({ shippedDir = SHIPPED_DIR, readDir = readdirSync, projectUnitsDir, units, declaredKeys, host }: ShippedDeps = {}) {
  return shippedUnits(shippedDir, { read: readDir, projectUnitsDir, prefix: units?.prefix, declaredKeys, host });
}

/**
 * The unit files this repository ships, sorted so a report reads the same way twice: the tool's (templates listed under the name
 * they install as) and, when there is one, the project's.
 * An `OPTIONAL_UNITS` template is listed only when `declaredKeys` holds its key: the real project's, read on first need, for the real directory,
 * and none for a fixture's, so a test directory is never switched on by a11ign's own declaration.
 * @param [dir] @param {{ read?: typeof readdirSync, projectUnitsDir?: string | null, prefix?: string, declaredKeys?: ReadonlySet<string> }} [deps]
 * @returns
 */
export function shippedUnits(dir: string = SHIPPED_DIR, { read = readdirSync, projectUnitsDir, prefix, declaredKeys, host }: { read?: typeof readdirSync; projectUnitsDir?: string | null; prefix?: string; declaredKeys?: ReadonlySet<string>; host?: HostConfig; } = {}): string[] {
  const projectDir = projectUnitsDir !== undefined ? projectUnitsDir : dir === SHIPPED_DIR ? PROJECT_UNITS_DIR : null;
  let keys: ReadonlySet<string> | undefined = declaredKeys;
  // THE HOST'S EVENTS, read on first need: the real host's for the real directory (or the `host` handed in), and none -- `poll` -- for a fixture's, as for `declaredKeys`.
  let hostRead = false;
  let events: Readonly<EventsDeclaration> | undefined;
  const hostAsks = (name: string) => {
    if (!hostRead) {
      events = (host ?? (dir === SHIPPED_DIR ? homeHostConfig() : undefined))?.events;
      hostRead = true;
    }
    return HOST_OPTIONAL_UNITS[name](events);
  };
  const asked = (name: string) => {
    if (Object.hasOwn(HOST_OPTIONAL_UNITS, name) && !hostAsks(name)) return false;
    if (!Object.hasOwn(OPTIONAL_UNITS, name)) return true;
    keys ??= dir === SHIPPED_DIR ? declaredProjectKeys() : new Set();
    return keys.has(OPTIONAL_UNITS[name]);
  };
  const own = namesIn(dir, read).filter(asked).flatMap((name) => {
    if (!name.endsWith(TEMPLATE_SUFFIX)) return isUnit(name) ? [name] : [];
    const rendered = renderedName(name, prefix ?? readUnitsDeclaration().prefix);
    return isUnit(rendered) ? [rendered] : [];
  });
  const theirs = projectDir === null ? [] : namesIn(projectDir, read).filter(isUnit);
  return [...new Set([...own, ...theirs])].sort();
}

export const isUnit = (name: string) => name.endsWith(".service") || name.endsWith(".timer");

/**
 * The unit-name prefix of the project this tool serves: the project's own declaration says it.
 * @param [deps]
 * @param deps.units the units
 */
export function unitPrefix({ units }: ShippedDeps = {}) {
  return (units ?? readUnitsDeclaration()).prefix;
}

/**
 * Where the workers account lives, from the host's declaration.
 * @param [deps]
 * @param deps.host the host
 */
export function workersDirectory({ host }: ShippedDeps = {}) {
  return (host ?? homeHostConfig()).gh.workers;
}

/**
 * Where the leads account, its config and its workspace list live.
 * @param [deps]
 * @param deps.host the host
 */
export function leadsDirectory({ host }: ShippedDeps = {}) {
  return (host ?? homeHostConfig()).gh.leads;
}

/**
 * ONE UNIT'S TEXT AS IT WOULD BE INSTALLED, or null when nothing ships under that name. The tool's own file first (a plain unit, else
 * the template it renders from), then the project's -- so a fixture directory of plain units behaves as it always did and the real
 * three come out RENDERED. NULL AND NOT "" when it is absent: two unreadable files would otherwise compare equal (`textOf`).
 * A template that will not render THROWS; it is a defect in the declaration, and reading it as "absent" would report a shipped unit
 * as never having existed.
 * @param unit @param {ShippedDeps} [deps] @returns {string | null}
 */
export function shippedUnitText(unit: string, deps: ShippedDeps = {}): string | null {
  const { toolDir, projectDir, read, values, host, beforeTicks, hostFile } = shippedContext(deps);
  const { env = process.env } = deps;
  const plain = textOf(join(toolDir, unit), read);
  if (plain !== null) return plain;
  const prefix = values().prefix;
  const shipped = `${unit.slice(prefix.length)}${TEMPLATE_SUFFIX}`;
  const template = unit.startsWith(prefix) ? textOf(join(toolDir, shipped), read) : null;
  if (template === null) return projectDir === null ? null : textOf(join(projectDir, unit), read);
  const rendered = renderTemplate(template, values(), unit);
  const declared = host().tool;
  if (declared === undefined) return rendered;
  const tool = runningToolOf(host(), env) ?? declared;
  const { checkout } = values();
  const settings = primarySettingsOf(host()) ?? checkout;
  const installed = toolForm(shipped, rendered, { tool, checkout, settings, beforeTicks: beforeTicks(), repo: readProjectRepo(settings, read) });
  const runnable = shipped === WORK_TICK_TEMPLATE && runsInstalledRelease(host(), env, tool) ? withoutWorkTickUpdate(installed) : installed;
  return settings === checkout ? runnable : namingHostFile(runnable, checkout, hostFile());
}

/** Whether `tool`, the directory a unit of `host` runs (as `env` places the agent-org home), is the installed `current` link: a version folder, which is not a git checkout. */
function runsInstalledRelease(host: HostConfig, env: NodeJS.ProcessEnv, tool: string): boolean {
  return tool === installedToolLink(toolDir(env, host.home));
}

/**
 * The installed `text` with every line that tells a service the host file is in `checkout` naming `hostFile` instead, the file the installer read
 * (HEY-2): a project whose settings are kept apart from its checkout has no host file in the repository, so a unit pointed there would refuse.
 */
function namingHostFile(text: string, checkout: string, hostFile: string): string {
  return text.replaceAll(`Environment=${HOST_ENV}=${checkout}/.agent-org/host.json`, `Environment=${HOST_ENV}=${hostFile}`);
}

/**
 * THE UNIT AS IT IS INSTALLED WHEN `host.json` NAMES A `tool`: the template's rendering with decision 3's lines changed. Every service
 * runs from the tool's checkout and is told where the host's declaration is, because the tool resolves its project from that and
 * REFUSES without it, and which repository `gh` asks about (`GH_REPO`), because its working directory is no longer the project's (measured 2026-10-02: `node src/work-gate.ts` from the checkout, with no `ATOMAUT_HOST`, died on
 * `<home>/.agent-org/project.json`). A template this does not know is returned as it rendered: a timer names no path of its own.
 * `settings` is the project's settings root, where its declaration is (its checkout unless the host keeps them apart, HEY-2).
 * @param shipped the template's name @param {string} rendered @param {{ tool: string, checkout: string, beforeTicks: BeforeTick[], repo?: string | null }} where
 */
export function toolForm(shipped: string, rendered: string, { tool, checkout, settings = checkout, beforeTicks, repo = null }: { tool: string; checkout: string; settings?: string; beforeTicks: BeforeTick[]; repo?: string | null; }) {
  const body = shipped === WORK_TICK_TEMPLATE ? workTickToolForm(rendered, tool, beforeTicks)
    : Object.hasOwn(OTHER_TOOL_FORMS, shipped)
      ? OTHER_TOOL_FORMS[shipped].reduce((text, [anchor, line]) => replaceOnce(text, anchor, line.replaceAll("$SETTINGS", settings).replaceAll("$CHECKOUT", checkout)),
        replaceOnce(rendered, /^WorkingDirectory=.*$/m, `WorkingDirectory=${tool}`))
      : rendered;
  if (body === rendered) return body;
  const workingDirectory = `WorkingDirectory=${tool}`;
  const has = (variable: string) => new RegExp(`^Environment=${variable}=`, "m").test(body);
  const added = [
    ...(has(HOST_ENV) ? [] : [`Environment=${HOST_ENV}=${checkout}/.agent-org/host.json`]),
    ...(repo === null || has(GH_REPO_ENV) ? [] : [`Environment=${GH_REPO_ENV}=${repo}`]),
  ];
  return added.length === 0 ? body : replaceOnce(body, /^WorkingDirectory=.*$/m, [workingDirectory, ...added].join("\n"));
}

/** The lines of the work-tick unit's tool form that update the tool's checkout: two comment lines and the `update-tool` step. */
const WORK_TICK_UPDATE_STEP = [
  "# TOOL FORM (ADR 0040, decision 3; #2793): the tool runs from its own checkout, so the update above is of THAT checkout, and each",
  "# project's declared `beforeTick` follows, run in the project's checkout, so the project keeps moving as its primary always did.",
  `ExecStartPre=-${TOOL_UPDATE_EXEC}`,
].join("\n");

/** What the work-tick unit says in place of {@link WORK_TICK_UPDATE_STEP} when it runs from the installed release. */
const WORK_TICK_INSTALLED_NOTE = "# TOOL FORM (HEY-110): the tool runs from the installed release (`current`), a version folder and not a git checkout, so there is no update step here; each project's declared `beforeTick` follows.";

/**
 * The work-tick unit's tool form WITHOUT its `update-tool` step, for a tool that is the installed `current` link: `update-tool` pulls a git checkout, and a version folder is not one, so the
 * step would fail on every tick (its `-` keeps the tick running, and nobody would read the failure). It stays for a checkout. Refuses an `installed` text (the unit as `workTickToolForm` returned
 * it) that does not hold the step exactly once, as `replaceOnce` does.
 */
export function withoutWorkTickUpdate(installed: string): string {
  const found = installed.split(WORK_TICK_UPDATE_STEP).length - 1;
  if (found !== 1) {
    throw new HostConfigRefusal("work-tick update step", `matches ${found} places of the unit it renders, not one; the installed release's form of the work tick cannot be placed`, "the unit template");
  }
  return installed.replace(WORK_TICK_UPDATE_STEP, () => WORK_TICK_INSTALLED_NOTE);
}

/**
 * DECISION 3'S FORM OF THE `work-tick` UNIT: exactly three lines change, and nothing else in the text does. `WorkingDirectory` becomes
 * the tool's path, `ExecStart` loses its `packages/agent-org/` prefix, and the one `ExecStartPre` becomes the tool's update followed
 * by each project's declared `beforeTick`, run IN that project's checkout (`env -C`, since a unit cannot set a directory per line).
 * Each keeps the leading `-` the line it replaces had: a failed update must not stop the tick.
 *
 * DONE ON THE RENDERED TEXT, BY ANCHOR, and not as more placeholders, because a host without `tool` must render today's bytes
 * (`host:check` compares them) and a template that gained a placeholder would have changed the file those bytes come from. An anchor
 * that does not match exactly once REFUSES: a template edited out from under this function is a defect to hear about, not a unit
 * that quietly stayed in the old form.
 *
 * THESE THREE LINES ARE NOT SUFFICIENT ON THEIR OWN (#2974, found before the cut by running the tool from its own checkout): a tool
 * that lives in `<tool>/src` resolves its project from `$ATOMAUT_HOST` and REFUSES without it, so `toolForm` adds that variable.
 * @param rendered the unit as it renders for a host with no `tool` @param {string} tool @param {BeforeTick[]} beforeTicks
 */
export function workTickToolForm(rendered: string, tool: string, beforeTicks: BeforeTick[]) {
  const steps = [
    WORK_TICK_UPDATE_STEP,
    ...beforeTicks.map(({ checkout, command }) => `ExecStartPre=-/usr/bin/env -C ${checkout} ${beforeTickCommand(tool, command)}`),
  ];
  return [
    [/^WorkingDirectory=.*$/m, `WorkingDirectory=${tool}`],
    [/^ExecStartPre=.*$/m, steps.join("\n")],
    [/^ExecStart=%h\/\.local\/bin\/node --import=\.\/packages\/agent-org\/src\/lib\/crash-exit\.ts packages\/agent-org\/src\/work-tick\.ts$/m, "ExecStart=%h/.local/bin/node --import=./src/lib/crash-exit.ts src/work-tick.ts"],
  ].reduce((text, [anchor, line]) => replaceOnce(text, (anchor as RegExp), (line as string)), rendered);
}

/**
 * A `beforeTick` AS THE UNIT RUNS IT. One that names a tool command (`atomaut primary:update`) runs that command's program from the
 * tool checkout, through the same table `bin.ts` reads, and not through the project's `node_modules`: a project's `pnpm run primary:update`
 * is `atomaut primary:update` from the copy its lockfile pins, a second version of the tool running on every tick (#3464). Any other
 * command is the project's own and is run as written. An unknown tool command REFUSES, since a unit that quietly ran nothing would leave
 * the checkout it was declared to move stale. The program is named by absolute path, and `node` is the host Node that strips types (#4388), because the command runs in the PROJECT's checkout (`env -C`), not the tool's.
 * @param tool @param {string} command
 */
function beforeTickCommand(tool: string, command: string) {
  if (!namesToolCommand(command)) return command;
  const [, name = "", ...args] = commandWords(command);
  if (!Object.hasOwn(COMMANDS, name)) {
    throw new HostConfigRefusal("beforeTick", `\`${command}\` names \`${name}\`, which is not one of the tool's commands`, "the project's declaration");
  }
  return ["%h/.local/bin/node", `${tool}/src/${(COMMANDS as Record<string, string>)[name]}`, ...FIXED_ARGS[name] ?? [], ...args].join(" ");
}

/**
 * The repository a project declares as its own (the first `code` entry, as `parseProjectDeclaration` reads it), or `null` when its
 * declaration names none. Lenient about the REST of the file on purpose: this is read beside `beforeTick` and must not be the second place
 * a half-written declaration is refused for an unrelated field; a value that IS there but is not a `owner/name` slug is refused, since it
 * is written into a unit line.
 * @param settings @param {typeof readFileSync} read @returns {string | null}
 */
export function readProjectRepo(settings: string, read: typeof readFileSync): string | null {
  const path = join(settings, PROJECT_DECLARATION_PATH);
  const parsed = JSON.parse((read as (p: string, e: "utf8") => string)(path, "utf8"));
  const repo = Array.isArray(parsed?.code) ? parsed.code[0]?.repo : undefined;
  if (repo === undefined) return null;
  if (typeof repo !== "string" || !REPO_SLUG.test(repo)) {
    throw new HostConfigRefusal("code[0].repo", `it is written into a unit line, so it must be owner/name, not ${JSON.stringify(repo)}`, path);
  }
  return repo;
}

/**
 * @returns
 */
export function shippedContext({ shippedDir, projectUnitsDir, read = readFileSync, host, units, env = process.env }: ShippedDeps = {}): {
    toolDir: string; projectDir: string | null; read: typeof readFileSync; values: () => Record<string, string>; host: () => HostConfig;
    beforeTicks: () => BeforeTick[]; hostFile: () => string;
} {
  let values: Record<string, string> | undefined;
  const toolDir = shippedDir ?? SHIPPED_DIR;
  return {
    toolDir,
    projectDir: projectUnitsDir !== undefined ? projectUnitsDir : toolDir === SHIPPED_DIR ? PROJECT_UNITS_DIR : null,
    read,
    host: () => host ?? homeHostConfig(),
    values: () => (values ??= withTool(host ?? homeHostConfig(), templateValues(host ?? homeHostConfig(), units ?? readUnitsDeclaration()), env)),
    beforeTicks: () => beforeTicksOf(host ?? homeHostConfig(), read),
    hostFile: () => hostConfigPath({ env }),
  };
}

/**
 * What each project the host serves asks to have run before a tick, in the order `host.json` lists them. A project that declares
 * none is skipped (it may need none), and a declaration that cannot be read REFUSES: a tick that silently skipped a project's
 * `beforeTick` would leave that project's checkout stale for as long as nobody looked.
 * @param host @param {typeof readFileSync} read @returns {BeforeTick[]}
 */
function beforeTicksOf(host: HostConfig, read: typeof readFileSync): BeforeTick[] {
  return host.projects.flatMap((project) => {
    const { id, checkout } = project;
    const settings = settingsOf(project);
    const command = readBeforeTick(settings, (read as (path: string, encoding: "utf8") => string));
    if (command === null) return [];
    if (namesToolCommand(command) && id !== host.primary) {
      throw new HostConfigRefusal("beforeTick", `\`${command}\` runs the tool, which serves the host's primary project (\`${host.primary}\`) and not \`${id}\``, join(settings, PROJECT_DECLARATION_PATH));
    }
    return [{ checkout, command }];
  });
}

/** @param command @returns {boolean} */
const namesToolCommand = (command: string): boolean => commandWords(command)[0] === TOOL_COMMAND_WORD;

/**
 * `@@tool@@` and `@@agentOrgHome@@`, which only the `agent-org` launcher takes. `@@tool@@` is the installed tool's `current` link when this machine has one (A11-285), else host.json's `tool`. Both keys are
 * ABSENT on a host that has neither, so a template that asks for them there is refused by name (`renderTemplate`) and never rendered with a guess.
 *
 * `@@agentOrgHome@@` is the home `@@tool@@` was looked for in (`agentOrgHome(env, host.home)`, the call `toolDir` makes), so the launcher exports the home whose `current` it runs and never another one (A11-586).
 *
 * THE LAUNCHER RUNS WHAT THE SERVICES RUN. host.json's `tool` is a checkout that `update-tool` moves, while every unit runs `<agent-org home>/tool/current` (`migrateInstall`), so a launcher that
 * ran the checkout was a second version of the tool on every agent's PATH, and `atomaut doctor` says so. host.json's `tool` itself does not change. The services take the same answer (`runningToolOf`, HEY-110).
 * @param host @param {Record<string, string>} values @param {NodeJS.ProcessEnv} env @returns {Record<string, string>}
 */
function withTool(host: HostConfig, values: Record<string, string>, env: NodeJS.ProcessEnv): Record<string, string> {
  const tool = runningToolOf(host, env);
  return tool === undefined ? values : { ...values, tool, agentOrgHome: agentOrgHome(env, host.home) };
}

/**
 * WHERE THE TOOL RUNS, the one answer the launcher's `@@tool@@` and every service's `WorkingDirectory` give (HEY-110, A11-588): the installed tool's `current` link when this machine has one
 * (A11-285), else host.json's `tool`, else `undefined` for a `host` that names neither. host.json's `tool` is a checkout that `update-tool` stopped moving (v0.277.0 on the host that logged
 * 129,000 restarts of its event tunnel, whose `host-exposure.ts` refuses a host file it has no fallback for), so a service that ran it ran other code than the launcher did. host.json's `tool`
 * itself does not change: it is also `clones["agent-org"]`, which reviews fetch from. `env` names the agent-org home the link is looked for in.
 */
export function runningToolOf(host: HostConfig, env: NodeJS.ProcessEnv): string | undefined {
  return installedToolLink(toolDir(env, host.home)) ?? host.tool;
}

/** The one standing seat that keeps its auto-memory (#3663, Done-when 1): it carries what a /clear would drop, and its index is cut instead. */
export const SEAT_KEEPING_AUTO_MEMORY = "ceo";

/** What a herdr label may hold, and what `host/claude` itself accepts: a name outside it could not match a label and must not reach the script. */
const SEAT_LABEL = /^[A-Za-z0-9._-]+$/;

/**
 * The roster's STANDING seats other than `ceo`, by the name herdr labels their workspace with: a `live` entry that is not `spare` and not a
 * family of instances (`worker-<n>`, whose instances carry `--settings` from `agentArgs`). TWO READINGS THAT ARE NOT "NONE" ARE KEPT APART: a
 * project whose declaration has no `roles` key has no roster by its own say (`project-roles.ts`: "or has none"), so it has no seats, `[]`; a
 * roster that could not be read or parsed is `null`, which is NOT the empty list, since an empty list renders a wrapper that switches nobody
 * and an unreadable roster must not install one.
 * @param [deps] @returns {string[] | null}
 * @param deps.projectRoot the projectRoot
 * @param deps.read the read
 */
export function autoMemorySeatLabels({ projectRoot, read = readFileSync }: ShippedDeps = {}): string[] | null {
  const roster = rosterFileOf(projectRoot);
  if ("labels" in roster) return roster.labels;
  return seatLabelsIn(roster.path, read);
}

function seatLabelsIn(path: string, read: typeof readFileSync): string[] | null {
  try {
    return liveSeatLabels(JSON.parse(String(read(path, "utf8"))));
  } catch {
    return null;
  }
}

function liveSeatLabels(roster: { live?: unknown }): string[] | null {
  if (!Array.isArray(roster.live)) return null;
  return (roster.live as { name?: unknown, spare?: unknown, family?: unknown }[])
    .filter((entry) => entry.spare !== true && entry.family === undefined)
    .map((entry) => entry.name)
    .filter((name): name is string => typeof name === "string" && SEAT_LABEL.test(name) && name !== SEAT_KEEPING_AUTO_MEMORY);
}

/**
 * Where the host keeps its programs on PATH -- `host.json`'s `binDir`. The routing wrapper installs here, and the board dispatch was
 * hand-placed here before this repository shipped it (NOT an install target for the dispatch).
 * @param [deps]
 * @param deps.host the host
 */
export function binDirectory({ host }: ShippedDeps = {}) {
  return (host ?? homeHostConfig()).binDir;
}

/**
 * The programs this repository ships beside its units, sorted: the host directory's, and (for the tool's own directory) the GitHub plugin's `host/`, where the scripts that run `gh` are (A11-160, step 9).
 *
 * `.sh` AND NOT "everything that is not a unit", so a README in that directory is still not a finding --
 * the property `shippedUnits`'s own test already pins one level up.
 * @param [dir] @param {{ read?: typeof readdirSync }} [deps]
 * @returns
 */
export function shippedHostScripts(dir: string = SHIPPED_DIR, { read = readdirSync, pluginDir = dir === SHIPPED_DIR ? PLUGIN_HOST_DIR : null }: { read?: typeof readdirSync; pluginDir?: string | null; } = {}): string[] {
  const scriptsIn = (where: string): string[] => {
    try {
      return read(where).map(String).filter((n) => n.endsWith(".sh"));
    } catch {
      return [];
    }
  };
  return [...new Set([...scriptsIn(dir), ...(pluginDir === null ? [] : scriptsIn(pluginDir))])].sort();
}

/** The variable that says which `gh` config, and so which account, a unit acts as. */
export const IDENTITY_ENV = "GH_CONFIG_DIR";

export function declaredAfter(declared: { value: string; line: string }[], { words, line }: { words: string[]; line: string }, variable: string): { value: string; line: string }[] {
  if (words.length === 0) return [];
  return [...declared, ...words.flatMap((word) => {
    const eq = word.indexOf("=");
    return eq > 0 && word.slice(0, eq) === variable ? [{ value: word.slice(eq + 1), line }] : [];
  })];
}

/**
 * `pnpm run <script>` SPAWNED FROM CODE, which no import edge carries.
 * `corpus-release-nightly.mjs` reaches `gh` only through `pnpmCliInvocation(["run", "corpus:release", ...])`
 * (`npmCliInvocation("npm", ["run", ...])` before #2889, still recognised here) -- an
 * import-closure walk alone reports it clean, and it is not. A `--silent` between `run` and the script is not handled.
 */
export const RUNS_PACKAGE_SCRIPT = /(?:["'`]npm["'`]\s*,\s*|pnpmCliInvocation\(\s*)\[\s*["'`]run["'`]\s*,\s*["'`]([^"'`]+)["'`]/g;
