// @ts-check
import { homedir } from "node:os";

import { TOOL_ROOT } from "../install/paths.ts";
import { versionNameOf } from "../install/tool-copy/tool-versions.ts";
import { attemptAsync, messageOf } from "../lib/attempt.ts";
import { liveToolVersion } from "../lib/versions/tool-version.ts";
import { blockOf } from "./concerns.ts";
import { pluginHealth } from "./health.ts";
import type { Failure, PluginHealth } from "./health.types.ts";
import type { Checked, CheckRun, Deferred, HealthSources, Late, Loaded, MessagingCheck, MessagingChecked, OutOfProcess, PluginFound, ScrubText, Target, Task } from "./health-read.types.ts";
import { settingsOfBlock } from "./loader.ts";
import type { LoadResult } from "./loader.types.ts";
import type { PluginCheck } from "./manifest.types.ts";
import { pluginNamed } from "./registry.ts";
import { cutOut, storedSecrets } from "./stored-secrets.ts";
import type { StoredSecrets } from "./stored-secrets.types.ts";
import type { MessagingState } from "./view.types.ts";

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

/** The name the messaging plugin's late checks are counted under: which plugin it is may not be known when they are late. */
export const MESSAGING_LATE = "messaging";

/**
 * What checks that did not finish within `ms` say, and the one thing to do.
 * @param ms how long they were allowed, in milliseconds
 */
export const lateWords = (ms: number): Failure => ({ why: `its checks did not finish within ${ms / 1000} seconds`, fix: "run atomaut doctor to see them" });

/**
 * The one failing row of a plugin whose checks did not finish in time.
 * @param name the plugin's name
 * @param ms how long its checks were allowed, in milliseconds
 */
const lateRow = (name: string, ms: number): PluginCheck => {
  const { why, fix } = lateWords(ms);
  return { name: `plugin ${name}`, ok: false, detail: why, fix };
};

const messagingStateOf = async (sources: HealthSources): Promise<MessagingState> => (sources.messaging === undefined ? NOT_READ : sources.messaging.state());

/** Runs `tasks` all at once. */
const together = <T>(tasks: readonly Task<T>[]): Promise<T[]> => Promise.all(tasks.map((task) => task()));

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
  return checkTargets(sources, targets, () => messagingFoundOf(sources, outOfProcess.messagingOf));
}

/**
 * Asks each target, then the messaging plugin, for its checks: all at once, each within the limit, when there is one. A check that does not finish in time is one failing row of its own, so one hung program never holds up the rest. Without a limit (doctor) they run one after another, to the end.
 * What they say is scrubbed of the stored secrets ({@link scrubbed}).
 * @param sources the health read, whose limit sets whether the checks run together
 * @param targets the plugins asked for their checks
 * @param messagingOf asks for the messaging plugin's checks, or null when none is enabled
 */
async function checkTargets(sources: HealthSources, targets: readonly Target[], messagingOf: MessagingCheck): Promise<Checked> {
  const before = await secretsNow(sources);
  const found = await askedTargets(sources, targets, messagingOf);
  const after = await secretsNow(sources);
  const { provider } = await messagingStateOf(sources);
  return scrubbed(found, [before, after], provider);
}

/**
 * What is stored now, with the values being saved.
 * @param sources the health read, which names the places and reads them
 */
async function secretsNow(sources: HealthSources): Promise<StoredSecrets> {
  const { catalog, providers, providersNow, blocks, deps, platform = process.platform, home = homedir(), alsoWithheld } = sources;
  const stored = await storedSecrets({ catalog, providers: providersNow === undefined ? [providers] : [providers, providersNow()], blocks, messaging: await messagingStateOf(sources), deps, platform, home });
  return { values: [...stored.values, ...(alsoWithheld?.() ?? [])], unread: stored.unread };
}

/** What the checks of `targets` and `messagingOf` said, as they said it, within the limit of `sources`. */
async function askedTargets(sources: HealthSources, targets: readonly Target[], messagingOf: MessagingCheck): Promise<Checked> {
  const { limitMs } = sources;
  const own = targets.map(({ name, run }) => () => checksOf(name, run, limitMs));
  const [found, messaging] = limitMs === undefined ? [await inTurn(own), await messagingOf()] : await Promise.all([together(own), messagingOf()]);
  const checks: Record<string, readonly PluginCheck[]> = Object.fromEntries(found.map(({ name, rows }) => [name, rows]));
  if (messaging !== null && "checks" in messaging) checks[messaging.provider] = messaging.checks;
  return { checks, messagingFailure: messaging !== null && "failure" in messaging ? messaging.failure : null, late: [...found.filter(({ isLate }) => isLate).map(({ name }) => ({ name, row: name })), ...lateMessaging(messaging)] };
}

/**
 * The one place every check's words pass before they leave: the stored secrets, as they were before the checks started and as they are once all have ended, are cut out of them.
 * @param found what the checks said
 * @param readings what was stored before and after
 * @param messaging the messaging plugin's name, or null when none is named
 */
function scrubbed(found: Checked, readings: readonly StoredSecrets[], messaging: string | null): Checked {
  const scrub = cutOut(readings.flatMap(({ values }) => values));
  const unread: Readonly<Record<string, string>> = Object.assign({}, ...readings.map((reading) => reading.unread));
  const checks = Object.fromEntries(Object.entries(found.checks).map(([name, rows]) => [name, rows.map((row) => scrubbedRow(row, scrub, unread[name]))]));
  const failure = found.messagingFailure;
  if (failure === null) return { ...found, checks };
  const service = messaging === null ? undefined : unread[messaging];
  return { ...found, checks, messagingFailure: service === undefined ? { why: scrub(failure.why), fix: scrub(failure.fix) } : withheldWords(service) };
}

/**
 * A check row with the values cut out of every word of it, or, for a plugin whose secret is unknown, with none of its words but its name. `ok` and `warning` are no words.
 * @param row the check row, as the plugin wrote it
 * @param row.name what the check is called
 * @param row.ok whether it passed
 * @param row.detail what it found
 * @param row.fix the one thing to do
 * @param row.warning whether a passing row is worth attention
 * @param row.repair what repairs it, which says what it does
 * @param scrub takes the values out of a sentence
 * @param unread the Keychain service that could not be read, when the plugin's secret is unknown
 */
function scrubbedRow({ name, ok, detail, fix, warning, repair }: PluginCheck, scrub: ScrubText, unread: string | undefined): PluginCheck {
  const kept = { name: scrub(name), ok, ...(warning !== undefined && { warning }) };
  if (unread !== undefined) {
    const words = withheldWords(unread);
    return { ...kept, detail: words.why, fix: words.fix };
  }
  return { ...kept, detail: scrub(detail), fix: typeof fix === "string" ? scrub(fix) : fix, ...(repair !== undefined && { repair: { ...repair, says: scrub(repair.says) } }) };
}

/** What a check's words say instead, when the secret in `service` that may be in them is unknown. */
const withheldWords = (service: string): Failure => ({ why: `its words are withheld: the Keychain service ${service} could not be read, so a secret in them could not be taken out`, fix: "unlock the Keychain, then read the plugins again" });

/** The messaging plugin's entry among the late checks, when `messaging` says they did not finish. */
function lateMessaging(messaging: MessagingChecked): readonly Late[] {
  if (messaging?.late !== true) return [];
  return [{ name: MESSAGING_LATE, row: "checks" in messaging ? messaging.provider : null }];
}

/** Runs `tasks` one after another. */
async function inTurn<T>(tasks: readonly Task<T>[]): Promise<T[]> {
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
async function checksOf(name: string, run: CheckRun, ms: number | undefined): Promise<PluginFound> {
  try {
    const rows = await within(run, ms);
    return rows === LATE ? { name, rows: [lateRow(name, ms ?? 0)], isLate: true } : { name, rows, isLate: false };
  } catch (error) {
    return { name, rows: [{ name: `plugin ${name}`, ok: false, detail: `its checks could not run: ${messageOf(error)}`, fix: "update atomaut, or the plugin" }], isLate: false };
  }
}

/** What `run` answers, or `LATE` when it has not answered within `ms`, when there is a limit. A throw is passed on. */
async function within<T>(run: Deferred<T>, ms: number | undefined): Promise<T | typeof LATE> {
  return ms === undefined ? run() : beforeDeadline(run, ms);
}

/** What `run` answers, or `LATE` once `ms` have passed without an answer. */
async function beforeDeadline<T>(run: Deferred<T>, ms: number): Promise<T | typeof LATE> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof LATE>((done) => { timer = setTimeout(() => done(LATE), ms); });
  try {
    return await Promise.race([Promise.try(run), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The messaging plugin's checks, run out of this process: the provider it names keys them, and checks that throw, or do not finish in time, are the messaging failure. Late ones are marked late
 * only when the project enables a messaging plugin, since there is none to read again otherwise.
 * @param sources the health read, with its time limit and the messaging plugin's state
 * @param run asks the messaging plugin for its checks, out of this process
 */
async function messagingFoundOf(sources: HealthSources, run: OutOfProcess["messagingOf"]): Promise<MessagingChecked> {
  const { limitMs } = sources;
  try {
    return await messagingAnswered(sources, await within(run, limitMs));
  } catch (error) {
    return { failure: { why: messageOf(error), fix: MESSAGING_FIX } };
  }
}

/** What the out-of-process run `found`, where `LATE` is one that did not finish in the time limit of `sources`. */
async function messagingAnswered(sources: HealthSources, found: Awaited<ReturnType<OutOfProcess["messagingOf"]>> | typeof LATE): Promise<MessagingChecked> {
  if (found !== LATE) return found.provider === null ? null : { provider: found.provider, checks: found.checks };
  const state = await messagingStateOf(sources);
  const failure = lateWords(sources.limitMs ?? 0);
  return state.provider !== null && state.enabled ? { failure, late: true } : { failure };
}

/**
 * The account of every concern and plugin from what loading read and what the checks found.
 * @param sources the health read's catalog, providers and version
 * @param loaded what loading read
 * @param checked what the checks found
 */
export const healthOf = (sources: HealthSources, loaded: Loaded, checked: Checked): PluginHealth =>
  pluginHealth({ catalog: sources.catalog, providers: sources.providers, messaging: loaded.messaging, load: loaded.load, checks: checked.checks, messagingFailure: checked.messagingFailure, unread: checked.unread, version: sources.version });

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
  return found.value === LATE ? { provider: state.provider, checks: [lateRow(state.provider, ms ?? 0)], late: true } : { provider: state.provider, checks: found.value };
}

/**
 * Loads the plugins the host enables and reads the project's messaging key, running no plugin's checks. Loading is its own call so the page can answer from it while the checks run.
 * @param sources the health read's catalog, providers, blocks and loader
 */
export async function loadPlugins(sources: HealthSources): Promise<Loaded> {
  const load = await sources.load(sources.providers, sources.catalog, { deps: sources.deps, blocks: sources.blocks });
  return { load: await withoutSecrets(sources, load), messaging: await messagingStateOf(sources) };
}

/** The loader's refusals in `load` quote what a plugin threw while it was built, so they lose the secrets `sources` names as a check's words do. Nothing is read when there is none. */
async function withoutSecrets(sources: HealthSources, load: LoadResult): Promise<LoadResult> {
  if (load.refusals.length === 0) return load;
  const { values, unread } = await secretsNow(sources);
  const scrub = cutOut(values);
  return { ...load, refusals: load.refusals.map((refusal) => ({ ...refusal, why: unread[refusal.plugin] === undefined ? scrub(refusal.why) : withheldWords(unread[refusal.plugin]).why })) };
}
