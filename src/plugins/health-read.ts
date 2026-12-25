// @ts-check
import { attemptAsync, messageOf } from "../lib/attempt.ts";
import { liveToolVersion } from "../lib/tool-version.ts";
import { TOOL_ROOT } from "../install/paths.ts";
import { versionNameOf } from "../install/tool-copy/tool-versions.ts";
import type { Providers } from "../ticket-mode/providers/providers.types.ts";
import { blockOf, type ProviderBlock } from "./concerns.ts";
import { type Failure, pluginHealth, type PluginHealth } from "./health.ts";
import { type LoadResult, settingsOfBlock } from "./loader.ts";
import type { Catalog, PluginCheck, PluginDeps } from "./manifest.ts";
import { pluginNamed } from "./registry.ts";
import type { MessagingState } from "./view.ts";

export type HealthSources = Readonly<{
  catalog: Catalog;
  providers: Providers;
  /** The blocks to load: all of them, or the code host alone for a host file the reader refused. */
  blocks: readonly ProviderBlock[];
  deps: PluginDeps;
  load: (providers: Providers, catalog: Catalog, options: Readonly<{ deps: PluginDeps; blocks: readonly ProviderBlock[] }>) => Promise<LoadResult>;
  /** The project's `messaging` key, and the checks of the plugin it names. Absent: messaging is not read. */
  messaging?: Readonly<{ state: () => Promise<MessagingState>; checks: () => Promise<readonly PluginCheck[]> }>;
  version: string;
  /** How long one plugin's checks may run, all of them at once, before they are reported as not finished (the board's page: `CHECK_MS`). Absent: they run one after another, to the end. */
  limitMs?: number;
}>;

/**
 * How the board runs the checks out of its process: one plugin's by its name, and the messaging plugin's, which answers the plugin the project enables (null for none) with its checks:
 * the project's declaration is read there too.
 */
export type OutOfProcess = Readonly<{
  checkOf: (plugin: string) => Promise<readonly PluginCheck[]>;
  messagingOf: () => Promise<Readonly<{ provider: string | null; checks: readonly PluginCheck[] }>>;
}>;

/** A plugin whose checks are asked for, and how they are run. */
type Target = Readonly<{ name: string; run: () => PluginCheck[] | readonly PluginCheck[] | Promise<readonly PluginCheck[]> }>;

/** What loading read: the plugins and the project's messaging key. Cheap: no plugin's checks have run. */
export type Loaded = Readonly<{ load: LoadResult; messaging: MessagingState }>;

/** What the checks found: each plugin's rows, by name, and why the messaging plugin's checks could not run, or null. */
export type Checked = Readonly<{ checks: Readonly<Record<string, readonly PluginCheck[]>>; messagingFailure: Failure | null }>;

export const CHECK_MS = 10_000;

const NOT_READ: MessagingState = { provider: null, why: "the host file is refused, so project.json is not read" };
const MESSAGING_FIX = "fix the messaging key: the project's project.json (`atomaut messaging:check` says what is wrong with it), or on a ticket-only host the tickets.messaging key of its host file (the refusal names the key)";

/**
 * atomaut's own release, `vX.Y.Z`: the name of the version folder it runs from (A11-169), else read off the checkout's tags. A checkout at no release says so, and one whose version cannot be
 * read says that: it never throws.
 */
export function toolVersionOf(): string {
  try {
    return versionNameOf(TOOL_ROOT) ?? liveToolVersion() ?? "no release tag";
  } catch {
    return "version unreadable";
  }
}

const LATE = Symbol("late");

/**
 * The one failing row of a plugin whose checks did not finish in time.
 * @param name the plugin's name
 * @param ms how long its checks were allowed, in milliseconds
 */
const lateRow = (name: string, ms: number): PluginCheck => ({ name: `plugin ${name}`, ok: false, detail: `its checks did not finish within ${ms / 1000} seconds`, fix: "run atomaut doctor to see them" });

type MessagingChecked = Readonly<{ provider: string; checks: readonly PluginCheck[] }> | Readonly<{ failure: Failure }> | null;

const messagingStateOf = async (sources: HealthSources): Promise<MessagingState> => (sources.messaging === undefined ? NOT_READ : sources.messaging.state());

/** Runs `tasks` all at once. */
const together = <T>(tasks: readonly (() => Promise<T>)[]): Promise<T[]> => Promise.all(tasks.map((task) => task()));

/**
 * Asks every bundled plugin the host file enables, then the messaging plugin, for its checks, each run out of this process. The plugins are named from the host file alone, as the
 * loader names them, and the messaging plugin is read out of it too, so no plugin's module and no project reader is loaded here: the board can run them at its start. A plugin's checks are synchronous (`spawnSync`), which is why each runs out of its process.
 * @param sources the health read's catalog, the host file's providers and the time limit
 * @param outOfProcess asks a plugin's checks, and the messaging plugin's, out of this process
 */
export function checkEnabled(sources: HealthSources, outOfProcess: OutOfProcess): Promise<Checked> {
  const targets = sources.blocks.flatMap((block): Target[] => {
    const report = sources.providers.blocks[block];
    const plugin = report.enabled ? pluginNamed(sources.catalog, report.provider) : undefined;
    return plugin?.where === "bundled" ? [{ name: plugin.name, run: () => outOfProcess.checkOf(plugin.name) }] : [];
  });
  return checkTargets(sources, targets, () => messagingFoundOf(outOfProcess.messagingOf, sources.limitMs));
}

/**
 * Asks each target, then the messaging plugin, for its checks: all at once, each within the limit, when there is one. A check that does not finish in time is one failing row of its own, so one hung program never holds up the rest. Without a limit (doctor) they run one after another, to the end.
 * @param sources the health read, whose limit sets whether the checks run together
 * @param targets the plugins asked for their checks
 * @param messagingOf asks for the messaging plugin's checks, or null when none is enabled
 */
async function checkTargets(sources: HealthSources, targets: readonly Target[], messagingOf: () => Promise<MessagingChecked>): Promise<Checked> {
  const { limitMs } = sources;
  const own = targets.map(({ name, run }) => () => checksOf(name, run, limitMs).then((checks) => [name, checks] as const));
  const [rows, messaging] = limitMs === undefined ? [await inTurn(own), await messagingOf()] : await Promise.all([together(own), messagingOf()]);
  const checks: Record<string, readonly PluginCheck[]> = Object.fromEntries(rows);
  if (messaging !== null && "checks" in messaging) checks[messaging.provider] = messaging.checks;
  return { checks, messagingFailure: messaging !== null && "failure" in messaging ? messaging.failure : null };
}

/** Runs `tasks` one after another. */
async function inTurn<T>(tasks: readonly (() => Promise<T>)[]): Promise<T[]> {
  const done: T[] = [];
  for (const task of tasks) done.push(await task());
  return done;
}

/**
 * A plugin's doctor checks, or the one failing row a plugin whose checks threw, or did not finish within `ms`, is. One plugin's failure never stops the others.
 * @param name the plugin asked for its checks
 * @param run asks the plugin for its checks
 * @param ms how long the checks may run, or undefined for no limit
 */
async function checksOf(name: string, run: () => PluginCheck[] | readonly PluginCheck[] | Promise<readonly PluginCheck[]>, ms: number | undefined): Promise<readonly PluginCheck[]> {
  try {
    const checks = await within(run, ms);
    return checks === LATE ? [lateRow(name, ms ?? 0)] : checks;
  } catch (error) {
    return [{ name: `plugin ${name}`, ok: false, detail: `its checks could not run: ${messageOf(error)}`, fix: "update atomaut, or the plugin" }];
  }
}

/** What `run` answers, or `LATE` when it has not answered within `ms`, when there is a limit. A throw is passed on. */
async function within<T>(run: () => T | Promise<T>, ms: number | undefined): Promise<T | typeof LATE> {
  return ms === undefined ? run() : beforeDeadline(run, ms);
}

/** What `run` answers, or `LATE` once `ms` have passed without an answer. */
async function beforeDeadline<T>(run: () => T | Promise<T>, ms: number): Promise<T | typeof LATE> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof LATE>((done) => { timer = setTimeout(() => done(LATE), ms); });
  try {
    return await Promise.race([Promise.resolve().then(run), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The messaging plugin's checks, run out of this process: the provider it names keys them, and checks that throw, or do not finish in time, are the messaging failure.
 * @param run asks the messaging plugin for its checks, out of this process
 * @param ms how long the checks may run, or undefined for no limit
 */
async function messagingFoundOf(run: OutOfProcess["messagingOf"], ms: number | undefined): Promise<MessagingChecked> {
  try {
    return messagingAnswered(await within(run, ms), ms);
  } catch (error) {
    return { failure: { why: messageOf(error), fix: MESSAGING_FIX } };
  }
}

/** What the out-of-process run `found`, where `LATE` is one that did not finish within `ms`. */
function messagingAnswered(found: Awaited<ReturnType<OutOfProcess["messagingOf"]>> | typeof LATE, ms: number | undefined): MessagingChecked {
  if (found === LATE) return { failure: { why: `its checks did not finish within ${(ms ?? 0) / 1000} seconds`, fix: "run atomaut doctor to see them" } };
  return found.provider === null ? null : { provider: found.provider, checks: found.checks };
}

/**
 * The account of every concern and plugin from what loading read and what the checks found.
 * @param sources the health read's catalog, providers and version
 * @param loaded what loading read
 * @param checked what the checks found
 */
export const healthOf = (sources: HealthSources, loaded: Loaded, checked: Checked): PluginHealth =>
  pluginHealth({ catalog: sources.catalog, providers: sources.providers, messaging: loaded.messaging, load: loaded.load, checks: checked.checks, messagingFailure: checked.messagingFailure, version: sources.version });

/**
 * Loads the plugins the host enables, asks each for its checks, and answers the account of every concern and plugin.
 * @param sources the health read's catalog, providers, blocks, loader and limit
 */
export async function readPluginHealth(sources: HealthSources): Promise<PluginHealth> {
  const loaded = await loadPlugins(sources);
  return healthOf(sources, loaded, await checkPlugins(sources, loaded));
}

/**
 * Asks every loaded plugin, then the messaging plugin, for its checks, run here. Running them starts programs (`security`, `claude mcp list`, `gh`), so this is async and its own call: the rest of the page must not wait on it.
 * @param sources the health read's providers, deps and time limit
 * @param loaded what loading read: the plugins and the messaging key
 */
export function checkPlugins(sources: HealthSources, loaded: Loaded): Promise<Checked> {
  const { providers, deps } = sources;
  const targets = [...loaded.load.loaded, ...loaded.load.unbuilt].flatMap(({ plugin, module }): Target[] => {
    const block = blockOf(plugin.concern);
    return block === null ? [] : [{ name: plugin.name, run: () => module.doctorChecks(settingsOfBlock(providers.blocks[block]), deps) }];
  });
  return checkTargets(sources, targets, () => messagingChecksOf(sources, loaded.messaging, sources.limitMs));
}

/**
 * The checks of the messaging plugin the project enables, or why they could not run; null when none is enabled.
 * @param sources the health read, with the messaging plugin's state and checks
 * @param state the messaging key the project declares
 * @param ms how long the checks may run, or undefined for no limit
 */
async function messagingChecksOf(sources: HealthSources, state: MessagingState, ms: number | undefined): Promise<MessagingChecked> {
  if (sources.messaging === undefined || state.provider === null || !state.enabled) return null;
  const { checks: run } = sources.messaging;
  const found = await attemptAsync(() => within(run, ms));
  if (!found.ok) return { failure: { why: messageOf(found.error), fix: MESSAGING_FIX } };
  return { provider: state.provider, checks: found.value === LATE ? [lateRow(state.provider, ms ?? 0)] : found.value };
}

/**
 * Loads the plugins the host enables and reads the project's messaging key, running no plugin's checks. Loading is its own call so the page can answer from it while the checks run.
 * @param sources the health read's catalog, providers, blocks and loader
 */
export async function loadPlugins(sources: HealthSources): Promise<Loaded> {
  const load = await sources.load(sources.providers, sources.catalog, { deps: sources.deps, blocks: sources.blocks });
  return { load, messaging: await messagingStateOf(sources) };
}
