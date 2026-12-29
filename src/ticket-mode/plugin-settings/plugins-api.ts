// @ts-check

/**
 * A secret is taken, never given: the answer holds no secret, a secret being a command that sets it or a write-only field with the place it is stored. Every refusal and check row is scrubbed of the value before it leaves.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

import { liveSwitchListener } from "../../install/listener-switch.ts";
import { agentOrgHome } from "../../install/paths.ts";
import { attentionOf } from "../../plugins/attention.ts";
import type { ClaudePlugins } from "../../plugins/attention.types.ts";
import type { CheckScope } from "../../plugins/check-child.types.ts";
import { foundInChild, pageDependencies } from "../../plugins/check-child-program.ts";
import type { PluginCliDependencies } from "../../plugins/cli.types.ts";
import { CHECK_MS, checkEnabled, checkPlugins, healthOf, loadPlugins, toolVersionOf } from "../../plugins/health-read.ts";
import type { Checked, HealthSources, OutOfProcess } from "../../plugins/health-read.types.ts";
import { loadEnabled } from "../../plugins/loader.ts";
import type { Catalog, PluginCheck } from "../../plugins/manifest.types.ts";
import { messagingStateOfFile } from "../../plugins/messaging-state.ts";
import { actionRequestOf, runAction } from "../../plugins/page-actions.ts";
import type { ActionDone } from "../../plugins/page-actions.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import type { MessagingState } from "../../plugins/view.types.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import { callOutcomes } from "../outside-calls/call-outcomes.ts";
import { PROVIDER_BLOCKS, providersOfText, resolveKnownProviders } from "../providers/providers.ts";
import { RepeatedReads } from "../repeated-reads/repeated-reads.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { knownHostFile } from "../settings/unknown-settings.ts";
import { SecretRefusal, secretRequestOf, storeSecret, withoutValue } from "../settings-view/secrets.ts";
import type { SecretDependencies, SecretRequest, Stored } from "../settings-view/secrets.types.ts";
import { baseOf } from "../settings-view/settings-edit.ts";
import type { EditFile } from "../settings-view/settings-edit.types.ts";
import { ticketFolder } from "../ticket-source/ticket-paths.ts";
import { holdLate, lateStateOf, runAgainLater, unreadByPlugin, unreadSecretWords } from "./late-checks.ts";
import { hostFactsOf, pluginName } from "./plugin-contract.ts";
import { sayRowChanges } from "./plugin-row-changes.ts";
import { pluginProblems } from "./plugins.ts";
import type { PluginProblems } from "./plugins.types.ts";
import type { BaseOptions, Held, PluginsAnswer, PluginsOptions, PluginsSeam, ReachOptions, ReadOptions, ScrubText, SecretChecked } from "./plugins-api.types.ts";
export type { PluginsAnswer } from "./plugins-api.types.ts";


/** How long `security` may take: a locked Keychain that waits on a prompt nobody sees is stopped, and the page says why. */
const SECURITY_MS = 30_000;

/**
 * `security -i` with `input` on its standard input: the value is never an argument of a process. Asynchronous, so the instance answers other requests meanwhile.
 * @param input the commands `security -i` reads, the value among them
 */
const runSecurity: SecretDependencies["security"] = (input) => new Promise((done) => {
  const child = spawn("security", ["-i"], { stdio: ["pipe", "pipe", "pipe"], timeout: SECURITY_MS });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
  child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
  child.on("error", (error) => done({ status: null, stdout, stderr: error.message }));
  child.on("close", (status, signal) => done({ status, stdout, stderr: signal === null ? stderr : `it did not answer within ${SECURITY_MS / 1000} s (is the Keychain locked?)` }));
  child.stdin.end(input);
});

/**
 * A check row with the value scrubbed out of what it says, since a plugin's check may quote what it read. Its repair is dropped: it is something to run in the process that diagnosed, never a field
 * the page is sent.
 * @param given the check row, as the plugin wrote it
 * @param given.repair the repair the row names, which is dropped
 * @param scrub takes the value out of a sentence
 */
const scrubbedRow = ({ repair: _repair, ...row }: PluginCheck, scrub: ScrubText): PluginCheck => ({ ...row, detail: scrub(row.detail), ...(typeof row.fix === "string" && { fix: scrub(row.fix) }) });

/** How long the last checks are answered before a read starts them again. A page left open does not run them more than once a minute. */
export const FRESH_MS = 60_000;

const UNCHECKED: Checked = { checks: {}, messagingFailure: null, late: [] };

/** How long past its time limit a child running a plugin's checks is killed: the limit's own row is answered first. */
const KILL_GRACE_MS = 1000;

/**
 * The board's log, where it says what it found (`ticket:serve: …` on its stderr, as the server's own lines are).
 * @param line what the board found, written after the `ticket:serve:` prefix
 */
const boardLog = (line: string): void => { process.stderr.write(`ticket:serve: ${line}\n`); };

const messageOf = (error: unknown): string => (Error.isError(error) ? error.message : String(error));

/**
 * The page's plugins: `read` and `act`, and `check` to run the checks now. With `warm` (the board, at its start) the first run of the checks starts when this is made, so the first read
 * normally finds them; the board's checks import no plugin's module in its process, so starting them there loads nothing the instance would not load.
 * The plugins' checks run programs, so the rest of the page must not wait on them or fail with them: the section is its own call, not part of `/api/settings`, and one plugin's failure never stops the others' rows.
 * The checks are answered from memory, since they took 13 s on a loaded host: a read never waits on them. A run that fails keeps the last checks, and the read that loads the plugins says why.
 * Checks are started again when they are stale, or when the page asks (its Retry, and "Read the plugins again", after a person fixes something elsewhere). A request made during a run waits for that run to end, since the run started before it.
 * Everything else is read fresh on every read, since it is cheap and an action must see the files as they are.
 * The answer is `pluginHealth`'s, the account doctor prints, so a failed plugin's reason and fix are doctor's word for word. The Claude Code plugins are read from the host file as it is now, so a save that changed the list is seen at once.
 * Each plugin's checks run in a child process of their own, all at once, since they run programs synchronously, which in this process would hold every other request still.
 * Checks that did not finish once are not read yet, and run again by themselves; the second time in a row they are a failure (`late-checks.ts`).
 * A change takes effect when the board restarts, since activation runs once per process.
 * One thread runs the checks, the request thread, so a late one is counted once. `act` and `secret` only write, and start none: the board thread carries them out, and the request thread then asks for fresh checks after an action and
 * `secretChecks` after a stored secret (checks that started before the store ran on its old value).
 * @param options the host file's path, the ticket settings, the seam a test replaces, and `warm`, whether the checks start when this is made
 */
export function pluginsApi(options: PluginsOptions) {
  const page = setupOf(options);
  if (options.warm === true) void startChecks(page);
  return {
    read: (readOptions?: ReadOptions) => readPage(page, readOptions),
    act: (body: Json) => actOn(page, body),
    check: () => startChecks(page),
    secret: (body: Json) => saveSecret(page, body),
    secretChecks: (body: Json) => checkSecret(page, body),
  };
}

function setupOf(options: PluginsOptions) {
  const { hostPath, settings, seam = {} } = options;
  const catalog = seam.catalog ?? defaultCatalog();
  const scope = scopeOf(settings);
  const dependencies = seam.deps ?? pageDependencies(scope);
  const load = seam.load ?? ((providers, cat, pluginDependencies) => loadEnabled(providers, cat, { deps: pluginDependencies }));
  const limitMs = seam.limitMs ?? CHECK_MS;
  const reach = reachOf({ hostPath, scope, seam, limitMs });
  const state = checkStateOf();
  return { hostPath, settings, seam, catalog, deps: dependencies, load, limitMs, rerunMs: seam.rerunMs ?? FRESH_MS, late: lateStateOf(), reads: new RepeatedReads({ now: seam.now ?? Date.now, calls: callOutcomes, log: seam.log ?? boardLog }), messaging: reach.messaging, outOfProcess: reach.outOfProcess, now: seam.now ?? Date.now, state, withheld: new Set<ScrubText>() };
}

/**
 * What one page's checks hold, read and changed through the functions it returns: the last checks held, the run in progress, how many fresh checks were asked for, and how many secrets wait to start their run.
 */
function checkStateOf() {
  let held: Held | null = null;
  let running: Promise<void> | null = null;
  let asks = 0;
  let waitingSecrets = 0;
  return {
    held: () => held, hold: (next: Held) => { held = next; },
    running: () => running, setRunning: (next: Promise<void> | null) => { running = next; },
    asks: () => asks, ask: () => { asks += 1; },
    isSecretWaiting: () => waitingSecrets > 0, startWaiting: () => { waitingSecrets += 1; }, stopWaiting: () => { waitingSecrets -= 1; },
  };
}

function scopeOf(settings: TicketSettings): CheckScope {
  return { stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones, dependencyEpic: settings.dependencyEpic };
}

/**
 * The checks a child answered with, as the page keeps them.
 * @param found what the child answered
 */
const checksOfChild = (found: Awaited<ReturnType<typeof foundInChild>>) => found.checks;

function reachOf(options: ReachOptions) {
  const { hostPath, scope, seam, limitMs } = options;
  const inChild = (plugin: string | null) => foundInChild({ ...scope, hostPath, plugin }, limitMs + KILL_GRACE_MS);
  const messaging = seam.messaging ?? { state: () => messagingStateOfFile(hostPath, seam.projectPath), checks: async () => checksOfChild(await inChild(null)) };
  const outOfProcess: OutOfProcess | null = seam.load === undefined ? { checkOf: async (plugin) => checksOfChild(await inChild(plugin)), messagingOf: () => inChild(null) } : null;
  return { messaging, outOfProcess };
}

type Page = ReturnType<typeof setupOf>;

async function readPage(page: Page, options: ReadOptions = {}): Promise<PluginsAnswer> {
  if (options.check === true) askAgain(page);
  const text = readText(page.hostPath);
  const bases = await basesOf({ hostPath: page.hostPath, projectPath: page.seam.projectPath });
  const sources = sourcesOf(page, text);
  const loaded = await loadPlugins(sources);
  if (isStale(page, text)) void startChecks(page);
  const last = page.state.held();
  const health = healthOf(sources, loaded, accounted(page, last, loaded.messaging));
  const claude = claudeOf(page, text);
  return { ...health, claude, attention: attentionOf(health, claude), note: hostNote(text, page.catalog), bases, checkedAt: last === null ? null : new Date(last.at).toISOString(), checking: page.state.running() !== null };
}

/** The checks the account is made of: the `last` held, or none, with why each plugin not read yet is not, as `limitMs` and `messaging` word it. */
const accounted = ({ limitMs }: Page, last: Held | null, messaging: MessagingState): Checked => ({ ...(last?.checked ?? UNCHECKED), unread: unreadByPlugin(last?.unread ?? [], messaging, limitMs) });

function claudeOf(page: Page, text: string | null): ClaudePlugins {
  const current = settingsOfText(text, page.settings, page.catalog);
  return claudePluginsOf(pluginProblems({ wanted: current.plugins, folder: ticketFolder(current, "<ticket>"), host: hostFactsOf(current) }, page.seam.claude));
}

function sourcesOf(page: Page, text: string | null): HealthSources {
  return { catalog: page.catalog, providers: providersOfText(text, page.catalog), blocks: PROVIDER_BLOCKS, deps: page.deps, load: (providers, cat, { deps }) => page.load(providers, cat, deps),
    messaging: page.messaging, version: page.seam.version ?? toolVersionOf(), limitMs: page.limitMs };
}

function isStale(page: Page, text: string | null): boolean {
  const held = page.state.held();
  return held === null || held.text !== text || held.asks !== page.state.asks() || page.now() - held.at >= FRESH_MS;
}

function startChecks(page: Page): Promise<void> {
  const current = page.state.running();
  if (current !== null) return current;
  const started = runAndClear(page);
  page.state.setRunning(started);
  return started;
}

async function runAndClear(page: Page): Promise<void> {
  try {
    await runChecks(page);
  } finally {
    page.state.setRunning(null);
  }
}

async function runChecks(page: Page): Promise<void> {
  const text = readText(page.hostPath);
  const started = page.state.asks();
  try {
    const checked = scrubbedChecked(await checksOn(page, text), withheldFrom(page));
    holdChecks(page, { checked, at: page.now(), text, asks: started });
  } catch {
    // Loading failed: every read fails on it too, with its reason.
  }
}

/**
 * Takes out of a sentence every secret whose check is pending. It is asked when a run has finished, not when it started: a run started for another reason after the store reads the new value too.
 * @param page the plugins page
 * @param page.withheld what takes each pending secret's value out of a sentence
 */
function withheldFrom({ withheld }: Page): ScrubText {
  return (text) => {
    let said = text;
    for (const scrub of withheld) said = scrub(said);
    return said;
  };
}

function scrubbedChecked(found: Checked, scrub: ScrubText): Checked {
  return { ...found, checks: Object.fromEntries(Object.entries(found.checks).map(([name, rows]) => [name, rows.map((row) => scrubbedRow(row, scrub))])) };
}

function holdChecks(page: Page, held: Omit<Held, "unread">): void {
  const log = page.seam.log ?? boardLog;
  const { checked, unread, said } = holdLate(page.late, held.checked, { limitMs: page.limitMs, rerunMs: page.rerunMs, reads: page.reads });
  page.state.hold({ ...held, checked, unread });
  sayRowChanges(page.settings.stateDir, said, log);
  runAgainLater(page.late, unread.length === 0 ? null : () => void startChecks(page), page.rerunMs);
}

async function checksOn(page: Page, text: string | null): Promise<Checked> {
  const sources = sourcesOf(page, text);
  return page.outOfProcess === null ? checkPlugins(sources, await loadPlugins(sources)) : checkEnabled(sources, page.outOfProcess);
}

/**
 * Asks for fresh checks, started once the run under way has ended. A secret waiting for that run starts one next, which answers this ask too: a run of the ask's own would make the save wait for one more.
 * @param page the plugins page that runs the checks
 */
function askAgain(page: Page): void {
  page.state.ask();
  void Promise.resolve(page.state.running()).then(() => (!page.state.isSecretWaiting() && isStale(page, readText(page.hostPath)) ? startChecks(page) : undefined));
}

/** The listener switch a test names in `seam`, or this machine's. */
const switchListenerOf = (seam: PluginsSeam): PluginCliDependencies["switchListener"] => seam.switchListener ?? liveSwitchListener(process.platform, homedir());

/**
 * Runs the action asked for.
 * @param page the plugins page the action is taken on
 * @param body the request's body, which names the action
 */
async function actOn(page: Page, body: Json): Promise<ActionDone> {
  const cliDependencies: PluginCliDependencies = { hostPath: page.hostPath, catalog: page.catalog, log: () => undefined, error: () => undefined, projectPath: page.seam.projectPath, outgoing: page.seam.outgoing, switchListener: switchListenerOf(page.seam) };
  return runAction(actionRequestOf(body), cliDependencies);
}

async function saveSecret(page: Page, body: Json): Promise<Stored> {
  return storeScrubbed(secretRequestOf(body), secretDependenciesOf(page.hostPath, page.catalog, page.seam));
}

/**
 * The plugin's check of a secret `saveSecret` stored, scrubbed of the value.
 * @param page the plugins page that runs the checks
 * @param body the request's body, which names the plugin and holds the value
 */
async function checkSecret(page: Page, body: Json): Promise<SecretChecked> {
  const { name, value } = secretRequestOf(body);
  return checkWithheld(page, name, withoutValue(value));
}

/**
 * The check of `plugin`, with every run that finishes meanwhile scrubbed by `scrub`.
 * @param page the plugins page that runs the checks
 * @param plugin the plugin whose secret was stored
 * @param scrub takes the secret's value out of a sentence
 */
async function checkWithheld(page: Page, plugin: string, scrub: ScrubText): Promise<SecretChecked> {
  try {
    page.withheld.add(scrub);
    return await checkedSecretOf(page, plugin);
  } finally {
    page.withheld.delete(scrub);
  }
}

async function checkedSecretOf(page: Page, plugin: string): Promise<SecretChecked> {
  const held = await heldOfOwnRun(page);
  if (held === null) return { checks: null, checkedAt: null, unread: `${plugin}'s check could not run on the stored secret: read the plugins again to see why.` };
  const rows = held.checked.checks[plugin];
  const messaging = await page.messaging.state();
  return { checks: rows === undefined ? null : [...rows], checkedAt: new Date(held.at).toISOString(), unread: unreadSecretWords(held, { plugin, messaging, limitMs: page.limitMs }) };
}

/**
 * Runs the checks once no run is under way, and answers what that run held, or null when it could not run: the checks then held are of before the store.
 * No `await` is between the last look and the start, since a page read or the timer starts runs too, and `startChecks` answers one already going. An ask made before meanwhile starts none (`askAgain`),
 * so the save waits for two runs at most.
 * @param page the plugins page that runs the checks
 */
async function heldOfOwnRun(page: Page): Promise<Held | null> {
  page.state.startWaiting();
  while (page.state.running() !== null) await page.state.running();
  page.state.stopWaiting();
  const before = page.state.held();
  await startChecks(page);
  const after = page.state.held();
  return after === before ? null : after;
}

/**
 * The Claude plugins as the page draws them, from what `pluginProblems` found: each one's install, its fix sentence, the contract it declares and its contract rows.
 * @param problems what `pluginProblems` found
 * @param problems.states each Claude plugin's install state
 * @param problems.contracts the contract each plugin declares
 * @param problems.rows the contract rows of each plugin
 */
export function claudePluginsOf({ states, contracts, rows }: PluginProblems): ClaudePlugins {
  return {
    readable: states.readable,
    plugins: states.plugins.map(({ plugin, installs, loads, why }) => {
      const declared = contracts.find(({ entry }) => entry === plugin);
      return { entry: plugin, name: declared?.name ?? pluginName(plugin), loads, why, installs, contract: declared?.contract ?? null, rows: rows.filter((row) => row.plugin === plugin) };
    }),
  };
}

/**
 * What the host file says now of the keys the Claude plugins are checked against. A file that does not parse as a whole (for any key, not only the plugins') falls back to the settings the board
 * started with, so the list shown is then the one the board started with, not the file's.
 * @param text the host file's text, or null when it cannot be read
 * @param started the settings the board started with
 * @param catalog the catalog the host file is read against
 */
function settingsOfText(text: string | null, started: TicketSettings, catalog: Catalog): TicketSettings {
  try {
    return text === null ? started : parseTicketSettings(knownHostFile(JSON.parse(text), catalog).host, { home: undefined, machine: undefined, catalog });
  } catch {
    return started;
  }
}

/**
 * The bases of the files a change may write: the host file, and the project's declaration when this machine has one. The bases are the files as they were when the plugins were read, so a file that
 * changes after is refused by the next action, not passed on stale information.
 * @param options the host file, and the project's declaration when this machine has one
 */
async function basesOf(options: BaseOptions): Promise<Partial<Record<EditFile, string>>> {
  const bases: Partial<Record<EditFile, string>> = {};
  for (const file of ["host.json", "project.json"] as const) {
    try {
      bases[file] = await baseOf(options, file);
    } catch {
      // A file that cannot be read has no base, and nothing is written to it.
    }
  }
  return bases;
}

/**
 * Why the reader refuses the host file, or null when it reads: the plugins are then shown as their defaults, and the page says so.
 * @param text the host file's text, or null when it cannot be read
 * @param catalog the catalog the host file is read against
 */
function hostNote(text: string | null, catalog: Catalog): string | null {
  if (text === null) return "the host file cannot be read, so the plugins are shown as their defaults";
  return refusalOf(text, catalog);
}

function refusalOf(text: string, catalog: Catalog): string | null {
  try {
    resolveKnownProviders(JSON.parse(text), catalog);
    return null;
  } catch (error) {
    return `the host file is refused, so the plugins are shown as their defaults: ${messageOf(error)}`;
  }
}

/**
 * The text of the host file, or null when it cannot be read.
 * @param path the host file's path
 */
function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * Stores the secret; a refusal, whatever said it, leaves with the value scrubbed out.
 * @param request the secret the page sent
 * @param dependencies where and how the secret is stored
 */
async function storeScrubbed(request: SecretRequest, dependencies: SecretDependencies): Promise<Stored> {
  try {
    const stored = await storeSecret(request, dependencies);
    return { ...stored, said: withoutValue(request.value)(stored.said) };
  } catch (error) {
    throw new SecretRefusal(withoutValue(request.value)(messageOf(error)));
  }
}

/**
 * What a secret is stored through: this machine's home, platform, user and `security`, unless the seam names a test's own.
 * @param hostPath the host file's path
 * @param catalog the catalog the host file is read against
 * @param seam the seam the page was made with
 */
function secretDependenciesOf(hostPath: string, catalog: Catalog, seam: PluginsSeam): SecretDependencies {
  const own = seam.secrets ?? {};
  return { hostPath, projectPath: seam.projectPath, catalog, outgoing: seam.outgoing, home: own.home ?? homedir(), agentOrgHome: own.agentOrgHome ?? agentOrgHome(),
    platform: own.platform ?? process.platform, user: own.user ?? process.env.USER, uid: own.uid ?? process.getuid?.() ?? -1, security: own.security ?? runSecurity };
}

export type PluginsApi = ReturnType<typeof pluginsApi>;
