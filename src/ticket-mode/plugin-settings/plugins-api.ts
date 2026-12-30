// @ts-check
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

import { liveSwitchListener } from "../../install/listener/listener-switch.ts";
import type { Secret } from "../../messaging/providers/secret.types.ts";
import { attentionOf } from "../../plugins/health-report/attention.ts";
import { checkEnabled, checkPlugins, healthOf,loadPlugins, toolVersionOf } from "../../plugins/health-report/health-read.ts";
import type { Checked, HealthSources } from "../../plugins/health-report/health-read.types.ts";
import type { PluginCliDependencies } from "../../plugins/management/cli.types.ts";
import { actionRequestOf, runAction } from "../../plugins/management/page-actions.ts";
import type { ActionDone } from "../../plugins/management/page-actions.types.ts";
import type { MessagingState } from "../../plugins/management/view.types.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import { PROVIDER_BLOCKS, providersOfText } from "../providers/providers.ts";
import { secretRequestOf } from "../settings-view/secrets.ts";
import { holdLate, runAgainLater, unreadByPlugin,unreadSecretWords } from "./late-checks.ts";
import { sayRowChanges } from "./plugin-row-changes.ts";
import type { Held, PluginsAnswer,PluginsOptions, PluginsSeam, ReadOptions, SecretChecked } from "./plugins-api.types.ts";
import type { Page } from "./plugins-api/page-setup.ts";
import { boardLog, FRESH_MS,setupOf } from "./plugins-api/page-setup.ts";
import { basesOf, claudeOf, hostNote } from "./plugins-api/read-page.ts";
import { saveSecret } from "./plugins-api/secrets.ts";

export type { PluginsAnswer } from "./plugins-api.types.ts";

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

export type PluginsApi = ReturnType<typeof pluginsApi>;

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
    const checked = withoutRepairs(await checksOn(page, text));
    holdChecks(page, { checked, at: page.now(), text, asks: started });
  } catch {
    // Loading failed: every read fails on it too, with its reason.
  }
}

/** The checks `found` without the repairs their rows name: each is something to run in the process that diagnosed, never a field the page is sent. */
function withoutRepairs(found: Checked): Checked {
  return { ...found, checks: Object.fromEntries(Object.entries(found.checks).map(([name, rows]) => [name, rows.map(({ repair: _repair, ...row }) => row)])) };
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

export function sourcesOf(page: Page, text: string | null): HealthSources {
  return { catalog: page.catalog, providers: providersOfText(text, page.catalog), blocks: PROVIDER_BLOCKS, deps: page.deps, load: (providers, cat, { deps }) => page.load(providers, cat, deps),
    messaging: page.messaging, version: page.seam.version ?? toolVersionOf(), limitMs: page.limitMs, providersNow: () => providersOfText(readText(page.hostPath), page.catalog),
    alsoWithheld: () => [...page.withheld].map((secret) => secret.reveal()), platform: page.seam.secrets?.platform, home: page.seam.secrets?.home };
}

export function startChecks(page: Page): Promise<void> {
  const current = page.state.running();
  if (current !== null) return current;
  const started = runAndClear(page);
  page.state.setRunning(started);
  return started;
}

/**
 * The text of the host file, or null when it cannot be read.
 * @param path the host file's path
 */
export function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * The plugin's check of a secret `saveSecret` stored, scrubbed of the value.
 * @param page the plugins page that runs the checks
 * @param body the request's body, which names the plugin and holds the value
 */
export async function checkSecret(page: Page, body: Json): Promise<SecretChecked> {
  const { name, value } = secretRequestOf(body);
  return checkWithheld(page, name, value);
}

/**
 * The check of `plugin`, with `value` taken out of every run meanwhile, beside what is stored: it may be replaced again before a run ends.
 * @param page the plugins page that runs the checks
 * @param plugin the plugin whose secret was stored
 * @param value the secret that was stored
 */
async function checkWithheld(page: Page, plugin: string, value: Secret): Promise<SecretChecked> {
  try {
    page.withheld.add(value);
    return await checkedSecretOf(page, plugin);
  } finally {
    page.withheld.delete(value);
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

const UNCHECKED: Checked = { checks: {}, messagingFailure: null, late: [] };

export async function readPage(page: Page, options: ReadOptions = {}): Promise<PluginsAnswer> {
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

export function isStale(page: Page, text: string | null): boolean {
  const held = page.state.held();
  return held === null || held.text !== text || held.asks !== page.state.asks() || page.now() - held.at >= FRESH_MS;
}

/**
 * Asks for fresh checks, started once the run under way has ended. A secret waiting for that run starts one next, which answers this ask too: a run of the ask's own would make the save wait for one more.
 * @param page the plugins page that runs the checks
 */
export function askAgain(page: Page): void {
  page.state.ask();
  void Promise.resolve(page.state.running()).then(() => (!page.state.isSecretWaiting() && isStale(page, readText(page.hostPath)) ? startChecks(page) : undefined));
}

/** The checks the account is made of: the `last` held, or none, with why each plugin not read yet is not, as `limitMs` and `messaging` word it. */
const accounted = ({ limitMs }: Page, last: Held | null, messaging: MessagingState): Checked => ({ ...(last?.checked ?? UNCHECKED), unread: unreadByPlugin(last?.unread ?? [], messaging, limitMs) });
