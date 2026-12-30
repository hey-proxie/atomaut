// @ts-check
/** module: what one plugins page is made with: the catalog, the loader, where its checks run, and the checks it holds */
import type { Secret } from "../../../messaging/providers/secret.types.ts";
import { loadEnabled } from "../../../plugins/activation/loader.ts";
import type { CheckScope } from "../../../plugins/health-report/check-child.types.ts";
import { foundInChild, pageDependencies } from "../../../plugins/health-report/check-child-program.ts";
import { CHECK_MS } from "../../../plugins/health-report/health-read.ts";
import type { OutOfProcess } from "../../../plugins/health-report/health-read.types.ts";
import { messagingStateOfFile } from "../../../plugins/management/messaging-state.ts";
import { defaultCatalog } from "../../../plugins/registry.ts";
import { callOutcomes } from "../../outside-calls/call-outcomes.ts";
import { RepeatedReads } from "../../repeated-reads/repeated-reads.ts";
import type { TicketSettings } from "../../settings/index.types.ts";
import { lateStateOf } from "../late-checks.ts";
import type { Held, PluginsOptions, ReachOptions } from "../plugins-api.types.ts";

/** How long the last checks are answered before a read starts them again. A page left open does not run them more than once a minute. */
export const FRESH_MS = 60_000;

/** How long past its time limit a child running a plugin's checks is killed: the limit's own row is answered first. */
const KILL_GRACE_MS = 1000;

/**
 * The board's log, where it says what it found (`ticket:serve: …` on its stderr, as the server's own lines are).
 * @param line what the board found, written after the `ticket:serve:` prefix
 */
export const boardLog = (line: string): void => { process.stderr.write(`ticket:serve: ${line}\n`); };

export const messageOf = (error: unknown): string => (Error.isError(error) ? error.message : String(error));

export function setupOf(options: PluginsOptions) {
  const { hostPath, settings, seam = {} } = options;
  const catalog = seam.catalog ?? defaultCatalog();
  const scope = scopeOf(settings);
  const dependencies = seam.deps ?? pageDependencies(scope);
  const load = seam.load ?? ((providers, cat, pluginDependencies) => loadEnabled(providers, cat, { deps: pluginDependencies }));
  const limitMs = seam.limitMs ?? CHECK_MS;
  const reach = reachOf({ hostPath, scope, seam, limitMs });
  const state = checkStateOf();
  return { hostPath, settings, seam, catalog, deps: dependencies, load, limitMs, rerunMs: seam.rerunMs ?? FRESH_MS, late: lateStateOf(), reads: new RepeatedReads({ now: seam.now ?? Date.now, calls: callOutcomes, log: seam.log ?? boardLog }), messaging: reach.messaging, outOfProcess: reach.outOfProcess, now: seam.now ?? Date.now, state, withheld: new Set<Secret>() };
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

export type Page = ReturnType<typeof setupOf>;
