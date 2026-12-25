#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: plugin -- list, install, enable, disable, uninstall and configure the atomaut plugins of this machine (A11-158)
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { liveSwitchListener } from "../install/listener-switch.ts";
import type { SwitchListener } from "../install/listener-switch.types.ts";
import { hostFilePath, readOrNull } from "../install/paths.ts";
import { listenerWanted } from "../messaging/listener-wanted.ts";
import type { ListenerWanted } from "../messaging/listener-wanted.types.ts";
import { attempt, messageOf } from "../lib/attempt.ts";
import { resolveProviders, type Providers } from "../ticket-mode/providers/providers.ts";
import { type Change, type ChangeShown, type EditFile, previewEdit, saveEdit, SettingsEditRefusal } from "../ticket-mode/settings-view/settings-edit.ts";
import { TicketSettingsRefusal } from "../ticket-mode/settings/settings-refusal.ts";
import { realPluginDeps } from "./active.ts";
import { readsConcernContract, unreadMajorRefusal } from "./version.ts";
import type { ImportModule } from "./loader.ts";
import type { Catalog, CatalogPlugin, PluginDeps, PluginModule, PluginSettings, StepResult } from "./manifest.ts";
import { configLines, type Plan, type PlanContext, planConfig, planDisable, planEnable, planInstall, PluginCommandRefusal, planUninstall } from "./manage.ts";
import { messagingStateOf } from "./messaging-state.ts";
import { defaultCatalog } from "./registry.ts";
import { formatList, viewConcerns } from "./view.ts";
import { gateHelpers } from "./reviewing-gate.ts";

const OK = 0;
const REFUSED = 1;
const USAGE = 2;

const USAGE_TEXT = [
  "usage: atomaut plugin list",
  "       atomaut plugin install <name> [--set key=value ...] [--replace]",
  "       atomaut plugin enable <name>",
  "       atomaut plugin disable <name>",
  "       atomaut plugin uninstall <name>",
  "       atomaut plugin config <name> [key ...] [key=value ...] [--unset key ...] [--confirm]",
].join("\n");

/** A plugin that is about to stop being the enabled one of its concern, loaded: the name it answers to on this machine (null when it has none), and its release. */
export type Outgoing = Readonly<{
  machineName: string | null;
  release: () => StepResult;
  /** Puts back what `release` removed, when the change is refused after it ran. Absent for a plugin that has none to put back. */
  restore?: (released: StepResult) => StepResult;
}>;

/** When each change is in force, and the file the save kept: null when nothing was saved. */
type Written = Readonly<{ inForce: readonly string[]; backup: string | null }>;

/** A plan on its way to the file: the changes to save, and the plugin they leave. */
type PlanWrite = Readonly<{ plan: Plan; outgoing: Outgoing | null; changes: readonly Change[] }>;

/** What the caller agreed to: the dangerous keys it confirmed, and the hash of the file it read. */
type Consent = Readonly<{ confirmed: readonly string[]; base?: string }>;

/** What the release took off, and what the save wrote. */
type Release = Readonly<{ released: StepResult | null; saved: Awaited<ReturnType<typeof saveEdit>> }>;

/** What the command reads and writes: the host file, the catalog and where its words go. A test passes a scratch file and its own catalog. */
export type PluginCliDeps = Readonly<{
  hostPath: string;
  catalog: Catalog;
  log: (line: string) => void;
  error: (line: string) => void;
  /** The project's declaration, when it is not the primary's (a test's). */
  projectPath?: string;
  /** Loads a plugin that a change switches off, given the settings it has. The default imports its module and builds it for this machine; a test passes its own. */
  outgoing?: (plugin: CatalogPlugin, settings: PluginSettings) => Promise<Outgoing>;
  /** Starts or stops the listener as a change turns messaging on or off (HEY-374). Absent, nothing is switched. */
  switchListener?: SwitchListener;
}>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether a release took anything off the machine: one that said nothing took nothing, so there is nothing to put back.
 * @param released the release's answer, or null when there was no release
 */
const removedSomething = (released: StepResult | null): released is StepResult => released !== null && released.detail !== "";

const OPTIONS = { set: { type: "string", multiple: true }, unset: { type: "string", multiple: true }, replace: { type: "boolean" }, confirm: { type: "boolean" } } as const;
const COMMANDS = ["list", "install", "enable", "disable", "uninstall", "config"];

/** What one command was given: the plugin it names, the words after it and the options. */
type Invocation = Readonly<{ name: string; rest: readonly string[]; sets: readonly string[]; unsets: readonly string[]; replace: boolean; confirm: boolean }>;

/**
 * The keys a `--confirm` names: every key the plan changes, so a dangerous one is confirmed by name. Without it, none.
 * @param plan the plan whose changes are confirmed
 * @param call the command as it was given
 */
const confirmedBy = (plan: Plan, call: Invocation): readonly string[] => (call.confirm ? plan.changes.map(({ key }: Change) => key) : []);

/**
 * One command: `argv` is what follows `atomaut plugin`. Answers the exit status: 0, 1 for a refusal, 2 for a command that is not one.
 * @param argv the words after `atomaut plugin`
 * @param deps the host file, catalog and output the command uses
 */
export async function runPlugin(argv: readonly string[], deps: PluginCliDeps): Promise<number> {
  const parsed = attempt(() => parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true }));
  if (!parsed.ok) return sayUsage(messageOf(parsed.error), deps);
  const [command, name = "", ...rest] = parsed.value.positionals;
  const { values } = parsed.value;
  const problem = usageProblem(command, name === "" ? undefined : name);
  if (problem !== null) return sayUsage(problem, deps);
  const call: Invocation = { name, rest, sets: values.set ?? [], unsets: values.unset ?? [], replace: values.replace === true, confirm: values.confirm === true };
  return runOrRefuse(command, call, deps);
}

/** Says on `deps` the `problem` with the words of a command, and how the command is used. */
function sayUsage(problem: string, deps: PluginCliDeps): number {
  deps.error(`atomaut plugin: ${problem}\n${USAGE_TEXT}`);
  return USAGE;
}

/** Runs `command`, which is one, as `call` gives it: answers OK, or REFUSED once `deps` has said why. */
async function runOrRefuse(command: string, call: Invocation, deps: PluginCliDeps): Promise<number> {
  try {
    await runCommand(command, call, deps);
    return OK;
  } catch (error) {
    return sayRefusal(error, deps);
  }
}

/** Says on `deps` why a command was refused. Rethrows an `error` that is not a refusal. */
function sayRefusal(error: unknown, deps: PluginCliDeps): number {
  if (!(error instanceof PluginCommandRefusal)) throw error;
  deps.error(`atomaut plugin: ${error.message}`);
  return REFUSED;
}

async function runCommand(command: string, call: Invocation, deps: PluginCliDeps): Promise<void> {
  const context = await planContextOf(deps);
  if (command === "list") deps.log(formatList(viewConcerns(context.providers, deps.catalog, context.messaging), deps.catalog));
  else if (command === "config") await configure(call, context, deps);
  else await change({ command, call, context, deps });
}

/**
 * Plans a command that changes the host file, and writes it.
 * @param options what the change is made with
 * @param options.command the command that changes the host file
 * @param options.call the command as it was given
 * @param options.context what the plan functions read
 * @param options.deps the host file, catalog and output the command uses
 */
async function change({ command, call, context, deps }: Readonly<{ command: string; call: Invocation; context: PlanContext; deps: PluginCliDeps }>): Promise<void> {
  const plans: Readonly<Record<string, () => Plan>> = {
    install: () => planInstall(call.name, { sets: call.sets, replace: call.replace }, context),
    enable: () => planEnable(call.name, context),
    disable: () => planDisable(call.name, context),
    uninstall: () => planUninstall(call.name, context),
  };
  const plan = plans[command]();
  await writePlan(plan, deps, { confirmed: confirmedBy(plan, call) });
}

/**
 * Writes a plan through the page's path, and says what changed. A refusal of the readers, of a release or of a dangerous key is thrown as a command refusal. `base` is the hash of the file as
 * the caller last read it (the Settings page's): a file that has changed since is refused, and nothing is released or written (A11-163). Answers when each change is in force, one sentence each,
 * and the file the save kept (null when the plan changed nothing, so nothing was saved).
 * @param plan the plan to write
 * @param deps the host file, catalog and output the command uses
 * @param options what the caller has confirmed and last read
 * @param options.confirmed the dangerous keys the caller confirmed by name
 * @param options.base the hash of the file as the caller last read it, when it has one
 */
export async function writePlan(plan: Plan, deps: PluginCliDeps, options: { confirmed: readonly string[]; base?: string }): Promise<Written> {
  const { confirmed, base } = options;
  if (plan.changes.length === 0) {
    deps.log(plan.said);
    return { inForce: [], backup: null };
  }
  const outgoing = plan.leaves === undefined ? null : await (deps.outgoing ?? loadOutgoing)(plan.leaves.plugin, plan.leaves.settings);
  const wantedBefore = wantedListener(deps);
  const written = await writeThroughPage({ plan, outgoing, changes: withoutOwnTerminal(plan, outgoing) }, { confirmed, base }, deps);
  await followListener(wantedBefore, deps);
  return written;
}

const wantedListener = (deps: PluginCliDeps): ListenerWanted => listenerWanted({ hostPath: deps.hostPath, home: homedir() });

/** Starts the listener when the save just made turned messaging on (`before` is what was wanted until then), and stops it when it turned it off, through `deps`. A refusal is said with the service's own words: the settings stay saved. */
async function followListener(before: ListenerWanted, deps: PluginCliDeps): Promise<void> {
  const after = wantedListener(deps);
  if (deps.switchListener === undefined || after === before || after === "unknown") return;
  const want = after === "on" ? "start" : "stop";
  const done = await deps.switchListener(want);
  if (!done.ok) throw new PluginCommandRefusal(`the settings are saved, but the listener did not ${want}: ${done.said}. Run \`atomaut ${want} listener\``);
}

/**
 * Releases, saves and says on `deps` what `write` changed under `consent`. A refusal of the page's path leaves as a command refusal.
 * Every write goes through the Settings page's own path: the change is spliced into the host file's text, so the person's `_` notes and layout stay, and the readers judge the text that would be written, so nothing they refuse is written.
 * @param write the plan's changes, with the plugin they leave
 * @param consent what the caller agreed to
 * @param deps the host file, catalog and output the command uses
 */
async function writeThroughPage(write: PlanWrite, consent: Consent, deps: PluginCliDeps): Promise<Written> {
  try {
    return sayWritten(write, await releaseAndSave(write, consent, deps), deps);
  } catch (error) {
    throw commandRefusalOf(error);
  }
}

/** What a write that failed with `error` throws: a refusal of the page's path as a command refusal, and anything else as it is. */
function commandRefusalOf(error: unknown): unknown {
  if (!(error instanceof SettingsEditRefusal)) return error;
  return new PluginCommandRefusal(/needs a second confirmation/.test(error.message) ? `${error.message}. Run it again with --confirm to make the change` : error.message);
}

async function releaseAndSave({ plan, outgoing, changes }: PlanWrite, { confirmed, base }: Consent, deps: PluginCliDeps): Promise<Release> {
  const options = { hostPath: deps.hostPath, projectPath: deps.projectPath, plugins: true } as const;
  const file: EditFile = plan.file ?? "host.json";
  const preview = await previewEdit(options, file, changes);
  refuseStale(preview.base, base);
  refuseUnconfirmed(preview.changes, confirmed);
  const released = releasePlugin(plan, outgoing);
  const save = () => saveEdit(options, file, { changes, answer: { base: preview.base, confirmed } });
  return { released, saved: await saveOrRestore({ save, plan, outgoing, released }) };
}

/** Refuses a file whose hash is `current` when the caller last read it as `seen`. */
function refuseStale(current: string, seen: string | undefined): void {
  if (seen !== undefined && seen !== current) throw new PluginCommandRefusal("the file changed since you looked: read it again");
}

function sayWritten({ plan, changes }: PlanWrite, { released, saved }: Release, deps: PluginCliDeps): Written {
  if (removedSomething(released)) deps.log(released.detail);
  if (changes.length < plan.changes.length) deps.log(`dropped ${plan.ownTerminal?.key}, which named ${plan.leaves?.plugin.name}'s own address (${plan.ownTerminal?.address})`);
  deps.log(plan.said);
  for (const change of saved.changes) deps.log(`  ${change.key}: ${change.old} -> ${change.new}${change.changed ? "" : " (unchanged)"}`);
  const inForce = [...new Set(saved.changes.map((change) => change.inForce))];
  for (const sentence of inForce) deps.log(`  ${sentence}`);
  deps.log(`  the file before this change is ${saved.backup}`);
  return { inForce, backup: saved.backup };
}

/**
 * The plugin's module and implementation, loaded for this machine to release what it put there. A plugin whose code is not a bundled module has nothing to release.
 * A plugin with nothing to release holds nothing on the machine, so it is not built, since a messaging plugin would read its secret files for it.
 * A plugin whose settings it cannot be built from cannot say what it holds, so the change is refused with its words, not crashed.
 * @param plugin the plugin the change leaves
 * @param settings the settings the plugin's block holds
 * @param importModule imports the plugin's entry module by its file URL
 */
export async function loadOutgoing(plugin: CatalogPlugin, settings: PluginSettings, importModule: ImportModule = (url) => import(url)): Promise<Outgoing> {
  if (plugin.where !== "bundled" || plugin.dir === null || plugin.entry === null) return { machineName: null, release: () => ({ ok: true, detail: "" }) };
  if (!readsConcernContract(plugin.concern, plugin.contract)) throw new PluginCommandRefusal(unreadMajorRefusal(plugin.name, plugin.concern, { version: plugin.contract }));
  const module = (await importModule(pathToFileURL(join(plugin.dir, plugin.entry)).href)) as PluginModule;
  const deps = realPluginDeps({ reviewing: gateHelpers(), env: process.env, stateDir: join(homedir(), ".local", "state", "atomaut"), pick: "assigned" });
  const machineName = module.release === undefined ? null : await nameOfBuilt(module, settings, deps);
  return {
    machineName,
    restore: (released) => module.restore?.(settings, deps, released) ?? { ok: true, detail: "" },
    release: releaseOf(module, settings, deps),
  };
}

/**
 * The name the built plugin answers to on this machine, or null when it has none or cannot be built.
 * @param module the plugin's loaded module
 * @param settings the settings the plugin's block holds
 * @param deps the dependencies the plugin is built with
 */
async function nameOfBuilt(module: PluginModule, settings: PluginSettings, deps: PluginDeps): Promise<string | null> {
  try {
    const implementation = module.create(settings, deps) as { machineName?: () => Promise<string | null> };
    return typeof implementation.machineName === "function" ? await implementation.machineName() : null;
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- the comment below gives the reason for the null
    // A plugin that cannot be built has no name to give, and its release says why it cannot run.
    return null;
  }
}

/**
 * The release of a loaded plugin: what its `release` took off the machine, and a throw as a refusal's words.
 * @param module the plugin's loaded module
 * @param settings the settings the plugin's block holds
 * @param deps the dependencies the plugin is built with
 */
function releaseOf(module: PluginModule, settings: PluginSettings, deps: PluginDeps): () => StepResult {
  return () => {
    try {
      return module.release?.(settings, deps) ?? { ok: true, detail: "" };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    }
  };
}

/**
 * The changes of a plan, with the `terminal` a switch drops when it names the machine of the plugin the switch leaves.
 * @param plan the plan whose changes are kept
 * @param outgoing the plugin the switch leaves, or null when it leaves none
 */
function withoutOwnTerminal(plan: Plan, outgoing: Outgoing | null): readonly Change[] {
  const own = plan.ownTerminal;
  if (own === undefined || outgoing === null || !namesMachine(own.address, outgoing.machineName)) return plan.changes;
  return plan.changes.filter((change) => change.key !== own.key);
}

/**
 * Whether a `terminal` template names `machineName`, the machine the plugin it was written for answered to: the plugin's own address, which the next plugin cannot serve.
 * @param address the `terminal` template's address
 * @param machineName the machine the plugin answered to, or null when it has none
 */
function namesMachine(address: string, machineName: string | null): boolean {
  if (machineName === null) return false;
  const url = attempt(() => new URL(address.replace(/\{[a-z]+\}/g, "x")));
  return url.ok && url.value.hostname === machineName;
}

/**
 * Refuses a change to a dangerous key that `--confirm` does not name, as `saveEdit` would, BEFORE anything is released: a write that is going to be refused must not take the board off the tailnet first.
 * @param shown the changes as the readers show them
 * @param confirmed the keys the caller confirmed by name
 */
function refuseUnconfirmed(shown: readonly ChangeShown[], confirmed: readonly string[]): void {
  const unconfirmed = shown.find(({ dangerous, changed, key }) => dangerous !== null && changed && !confirmed.includes(key));
  if (unconfirmed !== undefined) throw new SettingsEditRefusal(`${unconfirmed.key} is dangerous and needs a second confirmation that names it. It can break this: ${unconfirmed.dangerous}`);
}

/**
 * Releases the plugin a change leaves, now that the readers have accepted the change. REFUSES, with the plugin's words, when it cannot.
 * The plugin is released before it is switched off, so a release that cannot run refuses the change, and the file and the machine never disagree.
 * @param plan the plan whose change leaves the plugin
 * @param outgoing the plugin the change leaves, or null when it leaves none
 */
function releasePlugin(plan: Plan, outgoing: Outgoing | null): StepResult | null {
  if (outgoing === null) return null;
  const released = outgoing.release();
  if (!released.ok) throw new PluginCommandRefusal(`${plan.leaves?.plugin.name} could not be released, so nothing was changed: ${released.detail}`);
  return released;
}

/**
 * Saves the change; when the save fails AFTER a release (the file changed since the readers looked, or could not be written), the plugin is put back and the refusal says so, so the file and the machine agree.
 * @param options what the save is made with
 * @param options.save writes the change, and answers what it saved
 * @param options.plan the plan whose change was saved
 * @param options.outgoing the plugin the change leaves, or null when it leaves none
 * @param options.released what the release took off the machine, or null when nothing was released
 */
async function saveOrRestore({ save, plan, outgoing, released }: Readonly<{ save: () => ReturnType<typeof saveEdit>; plan: Plan; outgoing: Outgoing | null; released: StepResult | null }>): ReturnType<typeof saveEdit> {
  try {
    return await save();
  } catch (error) {
    if (!removedSomething(released)) throw error;
    throw refusalAfterRelease(error, plan.leaves?.plugin.name, putBack(outgoing, released));
  }
}

/** The refusal of a save that failed with `error` after the plugin `name` was released: it says whether `back`, the putting back, worked. */
function refusalAfterRelease(error: unknown, name: string | undefined, back: StepResult): SettingsEditRefusal {
  return new SettingsEditRefusal(`${messageOf(error)}. ${name} had been released, so ${back.ok ? "it was put back" : "it could NOT be put back"}${back.detail === "" ? "" : `: ${back.detail}`}`);
}

/**
 * Puts the released plugin back, and says whether it could: a plugin without a `restore` has nothing to put back, and one that throws is a plugin that could not.
 * @param outgoing the plugin the change leaves, or null when it leaves none
 * @param released what the release took off the machine
 */
function putBack(outgoing: Outgoing | null, released: StepResult): StepResult {
  try {
    return outgoing?.restore?.(released) ?? { ok: true, detail: "" };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * `config <name>` with only keys shows them; with `key=value` or `--unset` it changes them.
 * A secret is never printed: a setting that names a key file shows its path, and no file is read.
 * @param call the command as it was given
 * @param context what the plan functions read
 * @param deps the host file, catalog and output the command uses
 */
async function configure(call: Invocation, context: PlanContext, deps: PluginCliDeps): Promise<void> {
  const sets = [...call.sets, ...call.rest.filter((item) => item.includes("="))];
  if (sets.length === 0 && call.unsets.length === 0) {
    for (const line of configLines(call.name, call.rest, context)) deps.log(line);
    return;
  }
  const plan = planConfig(call.name, { sets, unsets: call.unsets }, context);
  await writePlan(plan, deps, { confirmed: confirmedBy(plan, call) });
}

/**
 * What is wrong with the words of the command, or null: no command, a command that is not one, or one that needs a plugin's name and has none.
 * @param command the first word of the command, if any
 * @param name the plugin's name, if the command gave one
 */
function usageProblem(command: string | undefined, name: string | undefined): string | null {
  if (command === undefined) return "no command given";
  if (!COMMANDS.includes(command)) return `\`${command}\` is not a command`;
  return command !== "list" && name === undefined ? `\`${command}\` needs a plugin name` : null;
}

/**
 * What the plan functions read: the providers the host file resolves to, the catalog, and what the project says of messaging. A host file the reader refuses is a command refusal.
 * @param deps the host file, catalog and project the context is read from
 */
export async function planContextOf(deps: Pick<PluginCliDeps, "hostPath" | "catalog" | "projectPath">): Promise<PlanContext> {
  const host = readHost(deps.hostPath);
  return { providers: providersOf(host, deps.catalog), catalog: deps.catalog, messaging: await messagingStateOf(host, deps.projectPath) };
}

function readHost(path: string): Record<string, unknown> {
  const text = attempt(() => readFileSync(path, "utf8"));
  if (!text.ok) throw new PluginCommandRefusal(`the host file ${path} cannot be read`);
  const parsed = attempt((): unknown => JSON.parse(text.value));
  if (parsed.ok && isObject(parsed.value)) return parsed.value;
  throw new PluginCommandRefusal(`the host file ${path} is not a JSON object`);
}

/**
 * The providers the reader makes of the host file, refused by its own words when it refuses the file.
 * @param host the host file, as a JSON object
 * @param catalog the plugins the host file may name
 */
function providersOf(host: Record<string, unknown>, catalog: Catalog): Providers {
  try {
    return resolveProviders(host, catalog);
  } catch (error) {
    if (error instanceof TicketSettingsRefusal) throw new PluginCommandRefusal(`the host file is refused, so no plugin can be changed: ${error.message}`);
    throw error;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  const hostPath = hostFilePath(process.env, homedir(), readOrNull);
  process.exitCode = await runPlugin(process.argv.slice(2), { hostPath, catalog: defaultCatalog(), log: (line) => console.log(line), error: (line) => console.error(line), switchListener: liveSwitchListener(process.platform, homedir()) });
}
