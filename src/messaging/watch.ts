import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { MessagingConfigRefusal, type MessagingOn, PROJECT_FILE, readMessagingConfig } from "./config.ts";
import { REFUSE_ASKING_ANNOUNCEMENTS_FLAG, createMessenger } from "./core.ts";
import { createLedger, describeError, redact } from "./ledger.ts";
import type { Readers } from "./placeholders.ts";
import { accountIsDeclared, defaultLedgerPath, trackerRepo } from "./state.ts";
import { SecretFileRefusal } from "./secret.ts";
import { type ProviderFactory, pluginProviders } from "./plugin.ts";
import { observeEmergencyUses } from "./sources/emergency-priority.ts";
import { observeIncidents } from "./sources/incidents.ts";
import type { Observation } from "./sources/stall.ts";
import { createReaders } from "./sources/readers.ts";
import { observeMilestones, readMilestonesFile, seenMilestoneKeys } from "./sources/milestones.ts";
import { observeReleases, seenKeys } from "./sources/releases.ts";
import { observeWatched } from "./sources/watched.ts";
import { observeSummary } from "./sources/summary.ts";
import { createWatchReaders, hostFiles } from "./watch-list.ts";
import { FAILURE_LEDGER_FILE, recordFailures, type FailureEvent } from "../failure-ledger.ts";
import { readUnitsDeclaration, stateEntryPath } from "../host-config.ts";
import { CANARY_STATE_FILE, machineryFlagOn, parseCanaryState } from "../ticket-mode/seat-prompt/canary-state.ts";
import { HOME_CHECKOUT, homeProjectDeclaration, TICKET_ONLY_CHECKOUT } from "../project-config.ts";
import { completionPath } from "../lib/tick-completion.ts";
import { settingsRootOf } from "../lib/settings-root.ts";
import { isBrokenRed } from "../red-pr.ts";
import type { AsyncRowsRun } from "../plugins/contracts/code-host-rows-facts.ts";
import { rows } from "../plugins/rows.ts";
import { sincePageSize, type SinceRead } from "../ticket-port/rows-since.ts";

const execFileAsync = promisify(execFile);
const GH_TIMEOUT_MS = 60_000;
const GH_MAX_BUFFER = 64_000_000;
const IDLE_ACTIONS = new Set(["duplicate", "held", "already-cleared", "resolved-before-sent", "abandoned"]);
const EXIT = Object.freeze({ ok: 0, failed: 1, refused: 2 });

/** The only methods a reader has. A fixture reader that throws on every OTHER name is how the tests prove the run is read-only. */
export const READ_METHODS = Object.freeze(["issuesLabelled", "issueComments", "mergedPullsSince", "redPulls"]);

const ALLOWED_VERBS = new Set(["issue list", "issue view", "pr list"]);
/** `--label` and `--search` are left out: `gh` sends them as a GitHub search, and no reader builds one. */
const ALLOWED_FLAGS = new Set(["-R", "--state", "--json", "--limit"]);
/** The REST paths `gh api` may be given, after `repos/<owner>/<name>/`: the ones `sources/readers.ts` reads, each a listing or a lookup. */
const READ_API_PATH = /^repos\/[\w.-]+\/[\w.-]+\/(pulls|issues|issues\/\d+\/comments|actions\/runs|actions\/workflows\/[\w.-]+\/runs|actions\/runs\/\d+\/jobs|releases|check-runs\/\d+\/annotations)(\?[\w=&.,%:-]*)?$/;
/** The two lookups the milestones source makes beyond `READ_API_PATH`, after `repos/<owner>/<name>/`: one issue, one pull request. A NUMBER, never a search. */
const MILESTONE_API_PATH = /^repos\/[\w.-]+\/[\w.-]+\/(issues|pulls)\/\d+$/;

/** A GraphQL document that is a QUERY: the keyword opens it, and no operation of another kind is in it. */
const GRAPHQL_QUERY = /^query=query[\s($]/;
const GRAPHQL_WRITE = /\b(?:mutation|subscription)\b/;

/**
 * What `gh` printed, started by the code host; the environment (and so the account) is the process's own. Asked when the first call is made, not when the reader is.
 * @param argv the arguments after `gh`
 */
const runGh: AsyncRowsRun = (argv) => rows().asyncRunnerWith({ timeoutMs: GH_TIMEOUT_MS, maxBuffer: GH_MAX_BUFFER, echo: false })(argv);

/** A `key` marks a note about one thing, logged once per distinct reason and not once per tick. */
export type Note = { reason: string; key?: string };

export type SourceContext = {
  github: any; repo: string; now: number; summary: { at: string; timezone: string } | null; readers: Record<string, any>;
  history: Record<string, any>[]; releaseRepos: readonly string[]; milestonesPath: string | null;
  watchReaders: Readers | undefined;
};
/** `unanswered` holds what should have answered and did not, which fails the run; the note that says why is in `notes`. */
type Observed = { events: Record<string, unknown>[]; notes: Note[]; unanswered?: string[] };
export type Source = { name: string; observe: (context: SourceContext) => Promise<Observed> };

const SUMMARY: Source = {
  name: "summary",
  async observe({ github, repo, now, summary }) {
    if (summary === null) return { events: [], notes: [] };
    const { events, unread } = await observeSummary({ github, repo, now, summary });
    return { events, notes: unread.map((reason) => ({ reason: `summary read: ${reason}` })) };
  },
};

/**
 * `fleet-watch` runs hourly (`OnCalendar=*:47`), so its state file is up to an hour old on a healthy host. `incidents.ts`'s 30-minute default would read
 * half of every hour as "the watcher stopped"; two missed firings and a margin is what a stopped watcher looks like.
 */
const FLEET_STATE_MAX_AGE_MS = 130 * 60_000;

/**
 * As {@link observed}, for a source whose failure to ask fails the run: all of it but a backlog still being read.
 * @param observation what the source read
 */
function failingWhenUnanswered(observation: Observation): Observed {
  return { ...observed(observation), unanswered: observation.cannotAsk.filter(({ progressing }) => !progressing).map(({ source }) => source) };
}

function observed({ events, cannotAsk, notApplicable = [] }: Observation): { events: Record<string, unknown>[]; notes: Note[]; } {
  const asked = cannotAsk.map(({ source, reason }) => ({ reason: `cannot-ask ${source}: ${reason}` }));
  const absent = notApplicable.map(({ source, reason }) => ({ key: `not-applicable:${source}`, reason: `not applicable: ${reason}` }));
  return { events, notes: [...asked, ...absent] };
}

const INCIDENTS: Source = {
  name: "incidents",
  async observe({ now, readers }) {
    return failingWhenUnanswered(await observeIncidents({ now: () => now, readers, config: { fleetStateMaxAgeMs: FLEET_STATE_MAX_AGE_MS }, log: () => {} }));
  },
};

/**
 * A test's fixture reader has no `api`, so releases are read only for a real host. Its first-run baseline is the ledger's `source-note` lines, which `recordNotes` writes once each.
 */
export const RELEASES: Source = {
  name: "releases",
  async observe({ github, history, releaseRepos }) {
    const { events, notes, cannotAsk } = await observeReleases({
      repos: releaseRepos, listReleases: (repo) => github.api(`repos/${repo}/releases?per_page=${RELEASES_PER_PAGE}`), seen: seenKeys(history), log: () => {},
    });
    const asked = failingWhenUnanswered({ events, cannotAsk });
    return { ...asked, notes: [...notes, ...asked.notes] };
  },
};

/**
 * The file is read and validated inside the source, so a malformed one costs only this source its tick.
 */
export const MILESTONES: Source = {
  name: "milestones",
  async observe({ github, repo, history, milestonesPath }) {
    if (milestonesPath === null) return { events: [], notes: [] };
    const readers = {
      readIssue: ({ repo: where, number }: { repo: string; number: number }) => github.api(`repos/${where}/issues/${number}`),
      readPull: ({ repo: where, number }: { repo: string; number: number }) => github.api(`repos/${where}/pulls/${number}`),
      readReleases: ({ repo: where }: { repo: string }) => github.api(`repos/${where}/releases?per_page=${RELEASES_PER_PAGE}`),
    };
    const { events, notes, cannotAsk } = await observeMilestones({
      milestones: readMilestonesFile(milestonesPath), readers, seen: seenMilestoneKeys(history), defaultRepo: repo, log: () => {},
    });
    return { events, notes: [...notes, ...observed({ events: [], cannotAsk }).notes] };
  },
};

/**
 * A watch ends once its final state has been told, which the ledger shows, so nothing here removes one. A caller that hands over no `watchReaders` constructs none and reads nothing for it.
 */
export const WATCHED: Source = {
  name: "watched",
  async observe({ repo, now, history, watchReaders }) {
    if (watchReaders === undefined) return { events: [], notes: [] };
    return observed(await observeWatched({ lines: history, readers: watchReaders, now: () => now, repo, log: () => {} }));
  },
};

/**
 * The gate decides and writes one failure-ledger line per use, and this source only reads those lines.
 */
export const EMERGENCY_PRIORITY: Source = {
  name: "emergency-priority",
  async observe({ github, now, readers }) {
    const readLedger = readers.readFailureLedger;
    if (typeof readLedger !== "function") return { events: [], notes: [] };
    return observed(await observeEmergencyUses({ readLedger: () => readLedger(), readRow: ({ repo: where, number }) => github.api(`repos/${where}/issues/${number}`), now: () => now }));
  },
};

/**
 * The sources this program asks, in order. `summary` is not among them: it is added only for a configuration that declares one (`sourcesFor`). `requests.ts` keeps `requestEvent` for `chairman:correct`, which still validates a brief.
 */
export const DEFAULT_SOURCES: readonly Source[] = Object.freeze([]);

/** The sources that read the host (systemd, files) as well as GitHub, asked only when the caller hands over the `readers` they need. */
export const HOST_SOURCES = Object.freeze([INCIDENTS, EMERGENCY_PRIORITY]);

/** The most one `gh api` call returns (GitHub's own cap), so a first read of a repository with a long history records all of it in one call. */
const RELEASES_PER_PAGE = 100;

/** `fleet-watch`'s own default state path (`packages/control/src/fleet-watch.mjs`'s `DEFAULT_STATE_PATH`), relative to the checkout its unit runs in: the one this unit runs in. */
const FLEET_WATCH_STATE = join("runs", "fleet-watch-state.json");

/** Where `fleet-watch` mirrors control's hourly drift record (`FLEET_DRIFT_MIRROR_PATH` there, A11-205), beside its state file. */
const FLEET_DRIFT_MIRROR = join("runs", "fleet-drift-mirror.json");

/**
 * What a caller may leave out. A spread and not parameter defaults: each default is a branch, and `main` was past the complexity limit. `root` is `HOME_CHECKOUT`
 * and NOT `process.cwd()` (#3485): the unit in tool form runs from the TOOL's checkout, which holds no `.agent-org/`, so a cwd root exited 2 on the project declaration.
 */
const DEFAULT_DEPS = () => ({
  root: HOME_CHECKOUT, env: process.env, home: homedir(), now: Date.now, github: undefined as any, readers: undefined as any,
  watchReaders: undefined as Readers | undefined,
  providers: pluginProviders() as Record<string, ProviderFactory>, fetch: globalThis.fetch,
  out: (line: string) => console.log(line), err: (line: string) => console.error(line),
});

/**
 * The exit code: 0 done (or off), 1 something failed this tick, 2 refused to start.
 * @param deps the injected dependencies, each optional
 * @param deps.root the checkout being watched
 * @param deps.env the process environment
 * @param deps.home the home whose ledger is written
 * @param deps.now the clock
 * @param deps.github the injected GitHub reader, if any
 * @param deps.readers the injected host readers, if any
 * @param deps.watchReaders the injected watch readers, if any
 * @param deps.providers the providers by name
 * @param deps.fetch the fetch the providers use
 * @param deps.out says a line on stdout
 * @param deps.err says a line on stderr
 * @param deps.refusesAskingAnnouncements whether announcements that ask are refused
 */
export async function main(deps: {
    root?: string; env?: Record<string, string | undefined>; home?: string; now?: () => number; github?: any; readers?: Record<string, any>; watchReaders?: Readers;
    providers?: Record<string, (config: any, context: { fetch: typeof fetch; log: (line: string) => void; }) => any>; fetch?: typeof fetch;
    out?: (line: string) => void; err?: (line: string) => void; refusesAskingAnnouncements?: boolean;
} = {}): Promise<number> {
  const { root, env, home, now, github, readers, watchReaders, providers, fetch: fetchImpl, out, err, refusesAskingAnnouncements } = { ...DEFAULT_DEPS(), ...deps };
  const hasNoProjectToWatch = root === TICKET_ONLY_CHECKOUT;
  if (hasNoProjectToWatch) return EXIT.ok;
  const config = loadConfig(root, home, err);
  if (config === null) return EXIT.refused;
  if (!config.enabled) return EXIT.ok;
  const refusal = refusalToStart({ config, env, github, providers });
  if (refusal !== null) {
    err(`messaging:watch: ${refusal.message}`);
    return refusal.code;
  }
  const provider = await buildProvider({ config, providers, fetch: fetchImpl, err });
  if (provider === null) return EXIT.failed;
  const { reader, refuses } = readerAndRefuses({ github, refusesAskingAnnouncements, err });
  const result = await runWatch(await watchArgs({ refuses, reader, provider, root, config, github, readers, watchReaders, now, home, err }));
  for (const { key, action } of result.decisions) if (!IDLE_ACTIONS.has(action)) out(`${key}: ${action}`);
  return exitCodeOf(result);
}

/**
 * The reader and the refusal flag: an INJECTED `github` is a test's, and the flag is read from the state only for a real host, as the readers are: a test that injects `github` says
 * what it means with `refusesAskingAnnouncements`.
 * @param need whose reader and flag are built
 * @param need.github the injected reader, if any
 * @param need.refusesAskingAnnouncements the caller's own flag, if any
 * @param need.err says a line
 * @returns the reader and the flag the watch runs with
 */
function readerAndRefuses({ github, refusesAskingAnnouncements, err }: { github: any; refusesAskingAnnouncements: boolean | undefined; err: (line: string) => void; }): { reader: any; refuses: boolean; } {
  const reader = github ?? createGhReader();
  const refuses = refusesAskingAnnouncements ?? (github === undefined && canaryFlagOn(REFUSE_ASKING_ANNOUNCEMENTS_FLAG, err));
  return { reader, refuses };
}

/**
 * The one pass's arguments: the reader, the provider and the repo, the summary and the release repos, the readers and watch readers of a real host, and the ledger.
 * @param need what the pass is asked with
 * @param need.refuses whether announcements that ask are refused
 * @param need.reader the reader the sources read through
 * @param need.provider the messaging provider
 * @param need.root the checkout being watched
 * @param need.config the loaded configuration
 * @param need.github the injected reader, if any
 * @param need.readers the injected readers, if any
 * @param need.watchReaders the injected watch readers, if any
 * @param need.now the clock
 * @param need.home the home whose ledger the pass writes
 * @param need.err says a line
 * @returns the arguments `runWatch` takes
 */
async function watchArgs({ refuses, reader, provider, root, config, github, readers, watchReaders, now, home, err }: { refuses: boolean; reader: any; provider: any; root: string; config: MessagingOn; github: any; readers: any; watchReaders: Readers | undefined; now: () => number; home: string; err: (line: string) => void; }): Promise<Parameters<typeof runWatch>[0]> {
  return {
    refusesAskingAnnouncements: refuses, failureLogPath: refuses ? stateEntryPath(FAILURE_LEDGER_FILE) : null,
    github: reader, provider, repo: trackerRepo(root), summary: config.summary, releaseRepos: github === undefined ? declaredCodeRepos(root) : [], milestonesPath: config.milestones,
    readers: readers ?? (github === undefined ? hostReaders({ root, home, err, github: reader }) : undefined),
    watchReaders: watchReaders ?? (github === undefined ? createWatchReaders(trackerRepo(root), now, await hostFiles({ root, err: (line) => err(`messaging:watch: ${line}`) })) : undefined),
    ledger: createLedger({ path: defaultLedgerPath(home), now }), now, log: err,
  };
}

/**
 * The provider, or null after saying why it could not be built (the line names the file and never holds a secret).
 * @param need what the provider is built from
 * @param need.config the messaging configuration
 * @param need.providers the providers by name
 * @param need.fetch the fetch the provider uses
 * @param need.err says a line
 */
async function buildProvider({ config, providers, fetch: fetchImpl, err }: { config: MessagingOn; providers: Record<string, (config: any, context: any) => any>; fetch: typeof fetch; err: (line: string) => void; }): Promise<unknown | null> {
  try {
    return await providers[config.provider](config, { fetch: fetchImpl, log: err });
  } catch (error) {
    return reportRefusal(error, SecretFileRefusal, err);
  }
}

/** Says an `expected` refusal on `err` and returns null; any other `error` is thrown on. */
function reportRefusal(error: unknown, expected: new (...args: any[]) => Error, err: (line: string) => void): null {
  if (!(error instanceof expected)) throw error;
  err(`messaging:watch: ${error.message}`);
  return null;
}

/**
 * Whether a machinery flag is ON in the canary state (agent-org#1222). Read here, in `main`, and handed to the core as a boolean, because the core reads no
 * file. An absent state is OFF; an unreadable one is OFF too, with a line saying so, so a broken state file keeps the guard off and never stops the watch.
 * @param name the machinery flag's name in the canary state
 * @param err says a line
 */
function canaryFlagOn(name: string, err: (line: string) => void): boolean {
  try {
    const path = stateEntryPath(CANARY_STATE_FILE);
    return machineryFlagOn(parseCanaryState(existsSync(path) ? readFileSync(path, "utf8") : null), name);
  } catch (error) {
    err(`messaging:watch: ${CANARY_STATE_FILE} is unreadable (${String((error as Error).message).split("\n")[0]}); ${name} reads OFF.`);
    return false;
  }
}

/**
 * The reads the incident sources run on, for a real host. An INJECTED `github` is a test's, and these reach systemd and files a test
 * must not touch, so there are none for it unless the test brings its own. The completion path is not imported from `wake.ts`, which reads the project
 * declaration at import, and a watcher that cannot import is the outage these readers exist to see.
 * @param need what the readers are built from
 * @param need.root the checkout being watched
 * @param need.home the home whose ledger is written
 * @param need.err says a line
 * @param need.github the GitHub reader, if one is injected
 */
function hostReaders({ root, home, err, github }: { root: string; home: string; err: (line: string) => void; github: any; }): ReturnType<typeof createReaders> {
  return createReaders({
    github, repo: trackerRepo(root), stateDir: dirname(defaultLedgerPath(home)), fleetStatePath: join(root, FLEET_WATCH_STATE), fleetDriftPath: join(root, FLEET_DRIFT_MIRROR),
    unit: workTickUnit(root, err), systemctl: runSystemctl,
    completionPath: completionPath(stateEntryPath("wake-ledger")),
    failureLedgerPath: stateEntryPath(FAILURE_LEDGER_FILE),
  });
}

/**
 * `systemctl <argv>`: only ever `--user show`, which `createReaders` builds and nothing else reaches.
 * @param argv the arguments for `systemctl`
 */
async function runSystemctl(argv: string[]): Promise<string> {
  const { stdout } = await execFileAsync("systemctl", argv, { timeout: GH_TIMEOUT_MS, encoding: "utf8" });
  return stdout;
}

/**
 * The work-tick unit's name, or undefined after saying why not.
 * @param root the checkout being watched
 * @param err says a line
 */
function workTickUnit(root: string, err: (line: string) => void): string | undefined {
  try {
    return `${readUnitsDeclaration(settingsRootOf(root)).prefix}work-tick.service`;
  } catch (error) {
    err(`messaging:watch: the work-tick unit's name is unknown, so incident:gate-crash cannot ask: ${describeError(error)}`);
    return undefined;
  }
}

/**
 * Why this program will not start, or null. Without a declared account, `gh` would spend a person's stored credentials, so the run refuses to start.
 * @param need what the program is asked with
 * @param need.config the loaded configuration
 * @param need.env the process environment
 * @param need.github the injected reader, if any
 * @param need.providers the providers by name
 */
function refusalToStart({ config, env, github, providers }: { config: MessagingOn; env: Record<string, string | undefined>; github: unknown; providers: Record<string, unknown>; }): { code: number; message: string; } | null {
  if (github === undefined && !accountIsDeclared(env)) {
    return { code: EXIT.refused, message: "no GitHub account is declared (GH_CONFIG_DIR, or an agent workspace); refusing to read as whoever `gh` last logged in as (#1967)" };
  }
  if (providers[config.provider] === undefined) {
    return { code: EXIT.failed, message: `messaging.provider is "${config.provider}" and this program has no implementation of it yet (row 3, ${homeProjectDeclaration().tracker[0].repo}#2902)` };
  }
  return null;
}

export function exitCodeOf({ decisions, failures, unanswered }: { decisions: { action: string; }[]; failures: string[]; unanswered: string[]; }): number {
  const refused = decisions.some(({ action }) => action === "failed" || action === "invalid");
  return failures.length > 0 || unanswered.length > 0 || refused ? EXIT.failed : EXIT.ok;
}

/**
 * Null after saying why.
 * @param root the checkout being watched
 * @param home the home whose configuration is read
 * @param err says a line
 */
function loadConfig(root: string, home: string, err: (line: string) => void): ReturnType<typeof readMessagingConfig> | null {
  try {
    return readMessagingConfig(resolve(root), { home });
  } catch (error) {
    return reportRefusal(error, MessagingConfigRefusal, err);
  }
}

/**
 * Every repository the project declares as code, each once: the packages whose releases the chairman is told about. `root` is the checkout, and the
 * declaration is under its settings root (HEY-2).
 */
export function declaredCodeRepos(root: string): string[] {
  const declared = JSON.parse(readFileSync(join(settingsRootOf(root), PROJECT_FILE), "utf8"))?.code;
  const repos = Array.isArray(declared) ? declared.map((entry) => entry?.repo).filter((repo) => typeof repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(repo)) : [];
  return [...new Set(repos)];
}

/**
 * One pass: observe, then tell. Everything it touches comes in as an argument, so a test owns the clock, the ledger, the reader and the
 * provider.
 *
 * `readers` is what the incident sources read through (`sources/readers.ts`). Given, they are asked after the label sources; absent, they are
 * NOT asked, which is a caller that has no host to read (a test's), never a production run: `main` always hands them over.
 * @param need what the pass is run with
 * @param need.github the GitHub reader
 * @param need.provider the messaging provider
 * @param need.ledger where the notes and decisions are recorded
 * @param need.now the clock
 * @param need.repo the tracker repository
 * @param need.readers the host readers, if any
 * @param need.summary the declared summary, or null
 * @param need.releaseRepos the repositories whose releases are read
 * @param need.milestonesPath the milestones file, or null
 * @param need.watchReaders the watch readers, if any
 * @param need.log says a line
 * @param need.sources the sources to ask, in order
 * @param need.coreConfig the core's configuration, if any
 * @param need.refusesAskingAnnouncements whether announcements that ask are refused
 * @param need.failureLogPath where refused announcements are logged, or null
 */
export async function runWatch({
  github, provider, ledger, now, repo, readers, summary, releaseRepos = [], milestonesPath = null, watchReaders, log = () => {},
  sources = sourcesFor({ summary, readers, releaseRepos, milestonesPath, watchReaders }), coreConfig, refusesAskingAnnouncements = false, failureLogPath = null,
}: {
        github: any; provider: any; ledger: ReturnType<typeof createLedger>; now: () => number; repo: string; readers?: Record<string, any>;
        summary: { at: string; timezone: string; } | null; releaseRepos?: readonly string[]; milestonesPath?: string | null;
        watchReaders?: Readers; log?: (line: string) => void; sources?: readonly Source[];
        coreConfig?: object; refusesAskingAnnouncements?: boolean; failureLogPath?: string | null;
    }): Promise<{ decisions: { key: string; action: string; }[]; failures: string[]; unanswered: string[]; }> {
  const history = ledger.read();
  const { events, notes, failures, unanswered } = await gather({ github, repo, now: now(), summary, readers: readers ?? {}, history, releaseRepos, milestonesPath, watchReaders }, sources);
  recordNotes({ notes, ledger, history, log });
  const onMisuse = (event: FailureEvent) => { if (failureLogPath !== null) recordFailures({ logPath: failureLogPath, events: [event], now: now(), report: log }); };
  const messenger = createMessenger({
    provider, ledger, now, config: coreConfig as Parameters<typeof createMessenger>[0]["config"], refusesAskingAnnouncements, onMisuse,
  });
  const decisions = await messenger.tick(events);
  for (const failure of failures) log(failure);
  return { decisions, failures, unanswered };
}

/**
 * THE SUMMARY SOURCE EXISTS ONLY WHEN DECLARED: an absent `messaging.summary` constructs none, so nothing is read for it and
 * nothing is sent. The source also answers nothing on a `null` summary, so a caller that hands one over in `sources` cannot send one either.
 * THE RELEASES SOURCE EXISTS ONLY FOR A HOST THAT DECLARES REPOSITORIES TO READ (`releaseRepos`), and `main` hands none to a caller that injected its own `github`.
 * THE MILESTONES SOURCE EXISTS ONLY WHEN `messaging.milestones` NAMES A FILE, and a caller that names none constructs none and reads nothing for it.
 * THE WATCHED SOURCE EXISTS ONLY FOR A CALLER THAT HANDS OVER `watchReaders`, and `main` builds them for a real host only.
 * @param need what the sources are chosen from
 * @param need.summary the declared summary, or null
 * @param need.readers the host readers, if any
 * @param need.releaseRepos the repositories whose releases are read
 * @param need.milestonesPath the milestones file, or null
 * @param need.watchReaders the watch readers, if any
 */
function sourcesFor({ summary, readers, releaseRepos, milestonesPath, watchReaders }: {
        summary: { at: string; timezone: string; } | null; readers: Record<string, any> | undefined; releaseRepos: readonly string[]; milestonesPath: string | null;
        watchReaders: Readers | undefined;
    }): readonly Source[] {
  const declared = summary === null ? DEFAULT_SOURCES : [...DEFAULT_SOURCES, SUMMARY];
  const withReleases = releaseRepos.length === 0 ? declared : [...declared, RELEASES];
  const withMilestones = milestonesPath === null ? withReleases : [...withReleases, MILESTONES];
  const withWatched = watchReaders === undefined ? withMilestones : [...withMilestones, WATCHED];
  return readers === undefined ? withWatched : [...withWatched, ...HOST_SOURCES];
}

/**
 * A note about one KEY is written to the ledger once per distinct reason, so a malformed options block is named when it appears and not
 * every five minutes until somebody edits the comment. A note with no key is a reading of the moment (a read failed) and is logged each time.
 * @param need what the notes are recorded with
 * @param need.notes the notes of the pass
 * @param need.ledger the ledger the notes are appended to
 * @param need.history the ledger lines read at the start of the pass
 * @param need.log says a line
 */
function recordNotes({ notes, ledger, history, log }: { notes: Note[]; ledger: ReturnType<typeof createLedger>; history: Record<string, any>[]; log: (line: string) => void; }) {
  for (const note of notes) {
    if (note.key === undefined) {
      log(note.reason);
    } else if (!alreadyNoted(history, note)) {
      ledger.append({ key: note.key, status: "invalid", kind: "source-note", error: note.reason });
      log(`${note.key}: ${note.reason}`);
    }
  }
}

/**
 * Whether this exact note about this key is already on the record, as the ledger writes it: a long path part is redacted there
 * @param history the ledger lines read at the start of the pass
 * @param note the note being checked
 */
function alreadyNoted(history: Record<string, any>[], note: Note): boolean {
  return history.some((line) => line.status === "invalid" && line.kind === "source-note" && line.key === note.key && line.error === redact(note.reason));
}

/**
 * A source that fails is skipped for the tick and the others run. Its events are not partly emitted: a summary that could read nothing sends nothing.
 * @param context what each source reads from
 * @param sources the sources to ask, in order
 */
async function gather(context: SourceContext, sources: readonly Source[]): Promise<Gathered> {
  const gathered: Gathered = { events: [], notes: [], failures: [], unanswered: [] };
  for (const source of sources) {
    try {
      await observeInto(gathered, source, context);
    } catch (error) {
      gathered.failures.push(`${source.name}: ${describeError(error)}`);
    }
  }
  return gathered;
}

type Gathered = { events: Record<string, unknown>[]; notes: Note[]; failures: string[]; unanswered: string[]; };

async function observeInto({ events, notes, unanswered }: Gathered, source: Source, context: SourceContext) {
  const observed = await source.observe(context);
  events.push(...observed.events);
  notes.push(...observed.notes);
  unanswered.push(...observed.unanswered ?? []);
}

/**
 * The real reader, over `gh`. `run` is injected so a test owns it, and every command it is given has been through `assertReadOnlyGh`.
 * A row's comments are read in full by `issueComments`, because the list returns only the oldest hundred. A red PR is `isBrokenRed` in `red-pr.ts`, and labels are fetched so a `hold:<session>` PR whose only red is the hold's own jobs is not reported as broken.
 * The merged pull requests are read newest-updated first back to `since`, since a connection cannot filter by `mergedAt`: a merge is an update, so none is missed. A window of more rows than `limit` throws, which the summary reads as unread.
 * @param need what the reader runs its commands with
 * @param need.run runs one argument list and resolves with what `gh` printed
 */
export function createGhReader({ run = runGh }: { run?: AsyncRowsRun; } = {}) {
  const readOnly: AsyncRowsRun = async (argv) => {
    assertReadOnlyGh(argv);
    return run(argv);
  };
  const connection = (ask: SinceRead): Promise<any[]> => rows().readRowsSinceAsync({ ask, run: readOnly });
  return {
    async issuesLabelled({ repo, label, comments = false, limit = 100 }: { repo: string; label: string; comments?: boolean; limit?: number; }) {
      const select = `number title url updatedAt${comments ? " comments(first:100){nodes{body createdAt authorAssociation}}" : ""}`;
      return connection({ kind: "issues", states: ["OPEN"], label, orderBy: "CREATED_AT", repo, select, newest: limit });
    },
    async issueComments({ repo, number }: { repo: string; number: number; }) {
      return rows().issueCommentsAsync({ repo, number, run: readOnly });
    },
    async mergedPullsSince({ repo, sinceMs, limit = 100 }: { repo: string; sinceMs: number; limit?: number; }) {
      const maxPages = Math.ceil(limit / sincePageSize()) + 1;
      const pulls = await connection({ kind: "pullRequests", states: ["MERGED"], orderBy: "UPDATED_AT", repo, select: "number mergedAt", since: new Date(sinceMs).toISOString(), maxPages });
      return pulls.filter((pull) => Date.parse(pull.mergedAt) >= sinceMs);
    },
    async redPulls({ repo, limit = 100 }: { repo: string; limit?: number; }) {
      return (await rows().openPullChecksAsync({ repo, limit, run: readOnly })).filter(isBrokenRed);
    },
    async api(path: string) {
      return rows().restGetAsync({ path, run: readOnly });
    },
  };
}

/**
 * The ban is in code, not in a comment: a later edit that reaches for `gh issue comment` fails here, before a process starts.
 * @param argv the arguments after `gh`
 * @throws {Error} when the command is anything but a list, or carries a flag the readers do not use
 */
export function assertReadOnlyGh(argv: readonly string[]) {
  if (argv[0] === "api") return assertReadOnlyApi(argv);
  const verb = argv.slice(0, 2).join(" ");
  if (!ALLOWED_VERBS.has(verb)) throw new Error(`chairman-watch reads only: \`gh ${verb}\` is not an allowed command`);
  const stray = argv.slice(2).find((token) => token.startsWith("-") && !ALLOWED_FLAGS.has(token));
  if (stray !== undefined) throw new Error(`chairman-watch reads only: \`gh ${verb} ${stray}\` is not an allowed flag`);
}

/**
 * `gh api <path>` and nothing after the path: a GET is the default and every flag that would change it (`-X`, `-f`, `-F`, `--input`) is a token this refuses.
 * The allowlist admits only a GET of the REST paths the readers use.
 * @param argv the arguments after `gh`
 */
function assertReadOnlyApi(argv: readonly string[]) {
  if (argv[1] === "graphql") return assertReadOnlyGraphql(argv);
  if (argv.length !== 2 || !(READ_API_PATH.test(argv[1]) || MILESTONE_API_PATH.test(argv[1]))) throw new Error(`chairman-watch reads only: \`gh api ${argv.slice(1).join(" ")}\` is not an allowed read`);
}

/**
 * `gh api graphql -f query=<a query> [-F name=value]...` and nothing else (#5076): a READ over GraphQL, which `rows-since.ts` builds. The one `-f` is the document, and it is
 * refused unless it is a `query` with no `mutation` or `subscription` in it; every other token is a `-F name=value` variable, the one flag that cannot change a verb.
 * @param argv the arguments after `gh`
 */
function assertReadOnlyGraphql(argv: readonly string[]) {
  const rest = argv.slice(2);
  const pairsOnly = rest.length >= 2 && rest.length % 2 === 0;
  const flagsRight = pairsOnly && rest.every((token, at) => (at % 2 === 1 ? at === 1 || !token.includes("=@") && !token.startsWith("@") : at === 0 ? token === "-f" : token === "-F"));
  const document = rest[1] ?? "";
  if (!flagsRight || !GRAPHQL_QUERY.test(document) || GRAPHQL_WRITE.test(document)) {
    throw new Error(`chairman-watch reads only: \`gh api graphql ${rest.join(" ").slice(0, 80)}\` is not an allowed read`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
