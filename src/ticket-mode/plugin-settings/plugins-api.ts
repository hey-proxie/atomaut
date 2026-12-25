// @ts-check

/**
 * A secret is taken, never given: the answer holds no secret, a secret being a command that sets it or a write-only field with the place it is stored. Every refusal and check row is scrubbed of the value before it leaves.
 */
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { agentOrgHome } from "../../install/paths.ts";
import { foundInChild, pageDependencies } from "../../plugins/check-child.ts";
import type { CheckScope } from "../../plugins/check-child.types.ts";
import type { PluginCliDependencies } from "../../plugins/cli.types.ts";
import { liveSwitchListener } from "../../install/listener-switch.ts";
import { actionRequestOf, runAction } from "../../plugins/page-actions.ts";
import type { ActionDone } from "../../plugins/page-actions.types.ts";
import { attentionOf } from "../../plugins/attention.ts";
import type { ClaudePlugins } from "../../plugins/attention.types.ts";
import type { PluginHealth } from "../../plugins/health.types.ts";
import { CHECK_MS, checkEnabled, checkPlugins, healthOf, loadPlugins, toolVersionOf } from "../../plugins/health-read.ts";
import type { Checked, HealthSources, OutOfProcess } from "../../plugins/health-read.types.ts";
import { loadEnabled } from "../../plugins/loader.ts";
import type { LoadResult } from "../../plugins/loader.types.ts";
import type { PluginDeps } from "../../plugins/manifest.types.ts";
import type { PluginCheck } from "../../plugins/manifest.types.ts";
import type { Catalog } from "../../plugins/manifest.types.ts";
import { messagingStateOfFile } from "../../plugins/messaging-state.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import type { MessagingState } from "../../plugins/view.types.ts";
import { hostFactsOf, pluginName } from "./plugin-contract.ts";
import { sayRowChanges } from "./plugin-row-changes.ts";
import { pluginProblems, type PluginProblems, type ProblemOptions } from "./plugins.ts";
import { PROVIDER_BLOCKS, type Providers, providersOfText, resolveProviders } from "../providers/providers.ts";
import { baseOf, type EditFile } from "../settings-view/settings-edit.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import { parseTicketSettings, type TicketSettings } from "../settings/settings.ts";
import { ticketFolder } from "../ticket-source/ticket-paths.ts";
import { type SecretDeps, SecretRefusal, type SecretRequest, secretRequestOf, type Stored, storeSecret, withoutValue } from "../settings-view/secrets.ts";

/** What the section reads and runs through, each replaceable by a test so no plugin is imported and no program is run. */
export type PluginsSeam = Readonly<{
  catalog?: Catalog;
  /** Loads the plugins the host enables; the default imports their modules. */
  load?: (providers: Providers, catalog: Catalog, deps: PluginDeps) => Promise<LoadResult>;
  deps?: PluginDeps;
  messaging?: Readonly<{ state: () => Promise<MessagingState>; checks: () => Promise<readonly PluginCheck[]> }>;
  version?: string;
  /** The project's declaration, when it is not the primary's (a test's). */
  projectPath?: string;
  outgoing?: PluginCliDependencies["outgoing"];
  /** Starts and stops the listener as a change turns messaging on or off (HEY-374). The default runs `atomaut start|stop listener` as a child, on macOS. */
  switchListener?: PluginCliDependencies["switchListener"];
  /** What the Claude Code plugins are read through: the install record and the machine's commands. The defaults are this machine's. */
  claude?: ProblemOptions;
  /** How long one plugin's checks may run (`CHECK_MS`), and the clock the checks' age is read on. A test's. */
  limitMs?: number;
  now?: () => number;
  /** Where the board says a plugin row's change (A11-274): the board's log. A test's. */
  log?: (line: string) => void;
  /** Where a secret typed on the page is stored and how (A11-445): this machine's home, platform, user and `security`, unless a test names its own. */
  secrets?: Partial<Pick<SecretDeps, "home" | "agentOrgHome" | "platform" | "user" | "uid" | "security">>;
}>;

/**
 * What the page is sent: the account of every plugin, the Claude Code plugins the host file lists, how many plugins need attention, a note when the host file is one the reader refuses (the
 * plugins are then shown as their defaults, and the page offers no control over them), and the `base` of each file a change would write. `checkedAt` is the ISO time the checks in it
 * finished, or null when none has yet (the account then has no check rows), and `checking` says the checks are running again.
 */
export type PluginsAnswer = PluginHealth & Readonly<{
  claude: ClaudePlugins; attention: number; note: string | null; bases: Readonly<Partial<Record<EditFile, string>>>; checkedAt: string | null; checking: boolean;
}>;

/** What storing a secret answers: what was stored where, and the plugin's own check rows run on it (null when the plugin is not enabled, so none ran), with when they finished. */
export type SecretDone = Stored & Readonly<{ checks: readonly PluginCheck[] | null; checkedAt: string | null }>;

/** How long `security` may take: a locked Keychain that waits on a prompt nobody sees is stopped, and the page says why. */
const SECURITY_MS = 30_000;

/**
 * `security -i` with `input` on its standard input: the value is never an argument of a process. Asynchronous, so the instance answers other requests meanwhile.
 * @param input the commands `security -i` reads, the value among them
 */
const runSecurity: SecretDeps["security"] = (input) => new Promise((done) => {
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
const scrubbedRow = ({ repair: _repair, ...row }: PluginCheck, scrub: (text: string) => string): PluginCheck => ({ ...row, detail: scrub(row.detail), ...(typeof row.fix === "string" ? { fix: scrub(row.fix) } : {}) });

/** How long the last checks are answered before a read starts them again. A page left open does not run them more than once a minute. */
export const FRESH_MS = 60_000;

const UNCHECKED: Checked = { checks: {}, messagingFailure: null };

/** How long past its time limit a child running a plugin's checks is killed: the limit's own row is answered first. */
const KILL_GRACE_MS = 1_000;

/** The last checks: what they found, when they finished, the host file's text they were run on, and how many times fresh checks had been asked for before they started. */
type Held = Readonly<{ checked: Checked; at: number; text: string | null; asks: number }>;

/**
 * The board's log, where it says what it found (`ticket:serve: …` on its stderr, as the server's own lines are).
 * @param line what the board found, written after the `ticket:serve:` prefix
 */
const boardLog = (line: string): void => { process.stderr.write(`ticket:serve: ${line}\n`); };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The page's plugins: `read` and `act`, and `check` to run the checks now. With `warm` (the board, at its start) the first run of the checks starts when this is made, so the first read
 * normally finds them; the board's checks import no plugin's module in its process, so starting them there loads nothing the instance would not load.
 * The plugins' checks run programs, so the rest of the page must not wait on them or fail with them: the section is its own call, not part of `/api/settings`, and one plugin's failure never stops the others' rows.
 * The checks are answered from memory, since they took 13 s on a loaded host: a read never waits on them. A run that fails keeps the last checks, and the read that loads the plugins says why.
 * Checks are started again when they are stale, or when the page asks (its Retry, and "Read the plugins again", after a person fixes something elsewhere). A request made during a run waits for that run to end, since the run started before it.
 * Everything else is read fresh on every read, since it is cheap and an action must see the files as they are.
 * The answer is `pluginHealth`'s, the account doctor prints, so a failed plugin's reason and fix are doctor's word for word. The Claude Code plugins are read from the host file as it is now, so a save that changed the list is seen at once.
 * Each plugin's checks run in a child process of their own, all at once, since they run programs synchronously, which in this process would hold every other request still.
 * A change takes effect when the board restarts, since activation runs once per process. Checks that started before a secret was stored ran on its old value, so `secret` runs them again after it.
 * @param options the host file's path, the ticket settings, the seam a test replaces, and `warm`, whether the checks start when this is made
 */
export function pluginsApi(options: Readonly<{ hostPath: string; settings: TicketSettings; seam?: PluginsSeam; warm?: boolean }>) {
  const page = setupOf(options);
  if (options.warm === true) void startChecks(page);
  return {
    read: (readOptions?: Readonly<{ check?: boolean }>) => readPage(page, readOptions),
    act: (body: Json) => actOn(page, body),
    check: (scrub?: (text: string) => string) => startChecks(page, scrub),
    secret: (body: Json) => saveSecret(page, body),
  };
}

function setupOf(options: Readonly<{ hostPath: string; settings: TicketSettings; seam?: PluginsSeam; warm?: boolean }>) {
  const { hostPath, settings, seam = {} } = options;
  const catalog = seam.catalog ?? defaultCatalog();
  const scope = scopeOf(settings);
  const deps = seam.deps ?? pageDependencies(scope);
  const load = seam.load ?? ((providers, cat, pluginDeps) => loadEnabled(providers, cat, { deps: pluginDeps }));
  const limitMs = seam.limitMs ?? CHECK_MS;
  const reach = reachOf({ hostPath, scope, seam, limitMs });
  const state = checkStateOf();
  return { hostPath, settings, seam, catalog, deps, load, limitMs, messaging: reach.messaging, outOfProcess: reach.outOfProcess, now: seam.now ?? Date.now, state };
}

/**
 * What one page's checks hold, read and changed through the functions it returns: the last checks held, the run in progress, and how many fresh checks were asked for.
 */
function checkStateOf() {
  let held: Held | null = null;
  let running: Promise<void> | null = null;
  let asks = 0;
  return {
    held: () => held, hold: (next: Held) => { held = next; },
    running: () => running, setRunning: (next: Promise<void> | null) => { running = next; },
    asks: () => asks, ask: () => { asks += 1; },
  };
}

function scopeOf(settings: TicketSettings): CheckScope {
  return { stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones, dependencyEpic: settings.dependencyEpic ?? null };
}

function reachOf(options: Readonly<{ hostPath: string; scope: CheckScope; seam: PluginsSeam; limitMs: number }>) {
  const { hostPath, scope, seam, limitMs } = options;
  const inChild = (plugin: string | null) => foundInChild({ ...scope, hostPath, plugin }, limitMs + KILL_GRACE_MS);
  const messaging = seam.messaging ?? { state: () => messagingStateOfFile(hostPath, seam.projectPath), checks: async () => (await inChild(null)).checks };
  const outOfProcess: OutOfProcess | null = seam.load === undefined ? { checkOf: async (plugin) => (await inChild(plugin)).checks, messagingOf: () => inChild(null) } : null;
  return { messaging, outOfProcess };
}

type Page = ReturnType<typeof setupOf>;

async function readPage(page: Page, options: Readonly<{ check?: boolean }> = {}): Promise<PluginsAnswer> {
  if (options.check === true) askAgain(page);
  const text = readText(page.hostPath);
  const bases = await basesOf({ hostPath: page.hostPath, projectPath: page.seam.projectPath });
  const sources = sourcesOf(page, text);
  const loaded = await loadPlugins(sources);
  if (isStale(page, text)) void startChecks(page);
  const last = page.state.held();
  const health = healthOf(sources, loaded, last?.checked ?? UNCHECKED);
  const claude = claudeOf(page, text);
  return { ...health, claude, attention: attentionOf(health, claude), note: hostNote(text, page.catalog), bases, checkedAt: last === null ? null : new Date(last.at).toISOString(), checking: page.state.running() !== null };
}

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

function startChecks(page: Page, scrub?: (text: string) => string): Promise<void> {
  const current = page.state.running();
  if (current !== null) return current;
  const started = runChecks(page, scrub).finally(() => page.state.setRunning(null));
  page.state.setRunning(started);
  return started;
}

async function runChecks(page: Page, scrub: (text: string) => string = (text) => text): Promise<void> {
  const text = readText(page.hostPath);
  const started = page.state.asks();
  try {
    const checked = scrubbedChecked(await checksOn(page, text), scrub);
    holdChecks(page, { checked, at: page.now(), text, asks: started });
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // Loading failed: every read fails on it too, with its reason.
  }
}

function scrubbedChecked(found: Checked, scrub: (text: string) => string): Checked {
  return { ...found, checks: Object.fromEntries(Object.entries(found.checks).map(([name, rows]) => [name, rows.map((row) => scrubbedRow(row, scrub))])) };
}

function holdChecks(page: Page, held: Held): void {
  page.state.hold(held);
  sayRowChanges(page.settings.stateDir, held.checked.checks, page.seam.log ?? boardLog);
}

async function checksOn(page: Page, text: string | null): Promise<Checked> {
  const sources = sourcesOf(page, text);
  return page.outOfProcess === null ? checkPlugins(sources, await loadPlugins(sources)) : checkEnabled(sources, page.outOfProcess);
}

function askAgain(page: Page): void {
  page.state.ask();
  void Promise.resolve(page.state.running()).then(() => (isStale(page, readText(page.hostPath)) ? startChecks(page) : undefined));
}

/** The listener switch a test names in `seam`, or this machine's. */
const switchListenerOf = (seam: PluginsSeam): PluginCliDependencies["switchListener"] => seam.switchListener ?? liveSwitchListener(process.platform, homedir());

async function actOn(page: Page, body: Json): Promise<ActionDone> {
  const cliDeps: PluginCliDependencies = { hostPath: page.hostPath, catalog: page.catalog, log: () => undefined, error: () => undefined, projectPath: page.seam.projectPath, outgoing: page.seam.outgoing, switchListener: switchListenerOf(page.seam) };
  try {
    return await runAction(actionRequestOf(body), cliDeps);
  } finally {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- says why the checks run again after a refusal too
    // A listener that did not start is a refusal after the save, so the checks are of the old file.
    askAgain(page);
  }
}

async function saveSecret(page: Page, body: Json): Promise<SecretDone> {
  const request = secretRequestOf(body);
  const stored = await storeScrubbed(request, secretDepsOf(page.hostPath, page.catalog, page.seam));
  await page.state.running();
  await startChecks(page, withoutValue(request.value));
  const held = page.state.held();
  const rows = held?.checked.checks[request.name];
  return { ...stored, checks: rows === undefined ? null : [...rows], checkedAt: held === null ? null : new Date(held.at).toISOString() };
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
    return text === null ? started : parseTicketSettings(JSON.parse(text), { home: undefined, machine: undefined, catalog });
  } catch {
    return started;
  }
}

/**
 * The bases of the files a change may write: the host file, and the project's declaration when this machine has one. The bases are the files as they were when the plugins were read, so a file that
 * changes after is refused by the next action, not passed on stale information.
 * @param options the host file, and the project's declaration when this machine has one
 */
async function basesOf(options: Readonly<{ hostPath: string; projectPath?: string }>): Promise<Partial<Record<EditFile, string>>> {
  const bases: Partial<Record<EditFile, string>> = {};
  for (const file of ["host.json", "project.json"] as const) {
    try {
      bases[file] = await baseOf(options, file);
    } catch {
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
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
    resolveProviders(JSON.parse(text), catalog);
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
 * @param deps where and how the secret is stored
 */
async function storeScrubbed(request: SecretRequest, deps: SecretDeps): Promise<Stored> {
  try {
    const stored = await storeSecret(request, deps);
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
function secretDepsOf(hostPath: string, catalog: Catalog, seam: PluginsSeam): SecretDeps {
  const own = seam.secrets ?? {};
  return { hostPath, projectPath: seam.projectPath, catalog, outgoing: seam.outgoing, home: own.home ?? homedir(), agentOrgHome: own.agentOrgHome ?? agentOrgHome(),
    platform: own.platform ?? process.platform, user: own.user ?? process.env.USER, uid: own.uid ?? process.getuid?.() ?? -1, security: own.security ?? runSecurity };
}

export type PluginsApi = ReturnType<typeof pluginsApi>;
