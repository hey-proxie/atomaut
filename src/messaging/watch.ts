import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { MessagingConfigRefusal, PROJECT_FILE, readMessagingConfig, doesTicketHostSetMessaging } from "./config.ts";
import type { MessagingOn } from "./config.types.ts";
import { REFUSE_ASKING_ANNOUNCEMENTS_FLAG, createMessenger } from "./core.ts";
import { createLedger, describeError, redact } from "./ledger/ledger.ts";
import type { Readers } from "./placeholders.types.ts";
import { accountIsDeclared, defaultLedgerPath, trackerRepo } from "./ledger/state.ts";
import { SecretFileRefusal } from "./providers/secret.ts";
import { type ProviderFactory, pluginProviders } from "./providers/plugin.ts";
import { observeEmergencyUses } from "./sources/emergency-priority.ts";
import { observeIncidents } from "./sources/incidents.ts";
import type { Observation } from "./sources/stall.types.ts";
import { observeMilestones, readMilestonesFile, seenMilestoneKeys } from "./sources/milestones.ts";
import { observeReleases, seenKeys } from "./sources/releases.ts";
import { observeWatched } from "./sources/watched.ts";
import { observeSummary } from "./sources/summary.ts";
import { createWatchReaders, hostFiles } from "./watch/watch-list.ts";
import { FAILURE_LEDGER_FILE, recordFailures } from "../failures/failure-ledger.ts";
import type { FailureEvent } from "../failures/failure-ledger.types.ts";
import { stateEntryPath } from "../host/host-config.ts";
import { hostFilePath } from "../install/paths.ts";
import { CANARY_STATE_FILE, machineryFlagOn, parseCanaryState } from "../ticket-mode/seat-prompt/canary-state.ts";
import { HOME_CHECKOUT, homeProjectDeclaration, TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import { settingsRootOf } from "../lib/settings-root.ts";
import { hostReaders } from "./host-readers.ts";

export { assertReadOnlyGh } from "./replies/gh-read-only-guard.ts";
import { createGhReader } from "./replies/gh-reader.ts";
export { createGhReader } from "./replies/gh-reader.ts";

const IDLE_ACTIONS = new Set(["duplicate", "held", "already-cleared", "resolved-before-sent", "abandoned"]);
const EXIT = Object.freeze({ ok: 0, failed: 1, refused: 2 });

/** The only methods a reader has. A fixture reader that throws on every OTHER name is how the tests prove the run is read-only. */
export const READ_METHODS = Object.freeze(["issuesLabelled", "issueComments", "mergedPullsSince", "redPulls"]);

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

type MainDeps = {
    root?: string; env?: Record<string, string | undefined>; home?: string; now?: () => number; github?: any; readers?: Record<string, any>; watchReaders?: Readers;
    providers?: Record<string, (config: any, context: { fetch: typeof fetch; log: (line: string) => void; }) => any>; fetch?: typeof fetch;
    out?: (line: string) => void; err?: (line: string) => void; refusesAskingAnnouncements?: boolean;
};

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
export async function main(deps: MainDeps = {}): Promise<number> {
  const { root, env, home, now, github, readers, watchReaders, providers, fetch: fetchImpl, out, err, refusesAskingAnnouncements } = { ...DEFAULT_DEPS(), ...deps };
  const configured = configToWatch({ root, home, env, out, err });
  if ("exit" in configured) return configured.exit;
  const started = await providerToStart({ config: configured.config, env, github, providers, fetch: fetchImpl, err });
  if ("exit" in started) return started.exit;
  const { reader, refuses } = readerAndRefuses({ github, refusesAskingAnnouncements, err });
  const result = await runWatch(await watchArgs({ refuses, reader, provider: started.provider, root, config: configured.config, github, readers, watchReaders, now, home, err }));
  for (const { key, action } of result.decisions) if (!IDLE_ACTIONS.has(action)) out(`${key}: ${action}`);
  return exitCodeOf(result);
}

type WatchSite = { root: string; home: string; env: Record<string, string | undefined>; out: (line: string) => void; err: (line: string) => void; };

function configToWatch({ root, home, env, out, err }: WatchSite): { exit: number; } | { config: MessagingOn; } {
  if (root === TICKET_ONLY_CHECKOUT) return { exit: exitWithNoProject(hostFilePath(env, home), { out, err }) };
  const config = loadConfig(root, home, err);
  if (config === null) return { exit: EXIT.refused };
  if (!config.enabled) return { exit: EXIT.ok };
  return { config };
}

/** The exit code of a host with no project, which has nothing to watch: one OFF line on `out` when no messaging is set in the host file at `hostPath` (HEY-374), silent when there is (a timer would repeat it), and a refusal on `err` when the file cannot be read. */
function exitWithNoProject(hostPath: string, { out, err }: Pick<WatchSite, "out" | "err">): number {
  try {
    if (!doesTicketHostSetMessaging(hostPath)) out(`messaging: OFF (no messaging is set in ${hostPath}); nothing to watch`);
    return EXIT.ok;
  } catch (error) {
    reportRefusal(error, MessagingConfigRefusal, err);
    return EXIT.refused;
  }
}

async function providerToStart({ config, env, github, providers, fetch: fetchImpl, err }: { config: MessagingOn; env: Record<string, string | undefined>; github: unknown; providers: Parameters<typeof buildProvider>[0]["providers"]; fetch: typeof fetch; err: (line: string) => void; }): Promise<{ exit: number; } | { provider: unknown; }> {
  const refusal = refusalToStart({ config, env, github, providers });
  if (refusal !== null) {
    err(`messaging:watch: ${refusal.message}`);
    return { exit: refusal.code };
  }
  const provider = await buildProvider({ config, providers, fetch: fetchImpl, err });
  return provider === null ? { exit: EXIT.failed } : { provider };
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

type WatchNeeds = {
        github: any; provider: any; ledger: ReturnType<typeof createLedger>; now: () => number; repo: string; readers?: Record<string, any>;
        summary: { at: string; timezone: string; } | null; releaseRepos?: readonly string[]; milestonesPath?: string | null;
        watchReaders?: Readers; log?: (line: string) => void; sources?: readonly Source[];
        coreConfig?: object; refusesAskingAnnouncements?: boolean; failureLogPath?: string | null;
};

type WatchResult = { decisions: { key: string; action: string; }[]; failures: string[]; unanswered: string[]; };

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
}: WatchNeeds): Promise<WatchResult> {
  const history = ledger.read();
  const { events, notes, failures, unanswered } = await gather({ github, repo, now: now(), summary, readers: readers ?? {}, history, releaseRepos, milestonesPath, watchReaders }, sources);
  recordNotes({ notes, ledger, history, log });
  const decisions = await tickMessenger({ provider, ledger, now, coreConfig, refusesAskingAnnouncements, failureLogPath, log, events });
  for (const failure of failures) log(failure);
  return { decisions, failures, unanswered };
}

type TickNeeds = {
  provider: any; ledger: ReturnType<typeof createLedger>; now: () => number; coreConfig?: object; refusesAskingAnnouncements: boolean;
  failureLogPath: string | null; log: (line: string) => void; events: Record<string, unknown>[];
};

async function tickMessenger({ provider, ledger, now, coreConfig, refusesAskingAnnouncements, failureLogPath, log, events }: TickNeeds): Promise<{ key: string; action: string; }[]> {
  const onMisuse = (event: FailureEvent) => { if (failureLogPath !== null) recordFailures({ logPath: failureLogPath, events: [event], now: now(), report: log }); };
  const messenger = createMessenger({
    provider, ledger, now, config: coreConfig as Parameters<typeof createMessenger>[0]["config"], refusesAskingAnnouncements, onMisuse,
  });
  const decisions = await messenger.tick(events);
  return decisions;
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
  unanswered.push(...(observed.unanswered ?? []));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
