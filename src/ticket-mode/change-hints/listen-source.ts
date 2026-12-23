// @ts-check
/**
 * The `gh-listen` source of change hints (HEY-287): one listener on each open pull request of a run, newest first, for the repositories no webhook serves. It needs no App, webhook or public address.
 *
 * EARLIER EVENTS ARE NOT REPLAYED, so each attach reads the pull request once. A listener that ends is started again at the next look, and after three failures in a row its repository is left to the timers for ten minutes.
 */
import type { PullListener } from "../../plugins/contracts/code-host.ts";
import { parsePull, repositorySlugOf } from "../board-view/pull-url.ts";
import type { Listening } from "./event-source.ts";
import type { ChangeHint } from "./hint.ts";

/** How often the listeners are matched to the open pull requests, in ms. */
export const LISTEN_LOOK_MS = 5_000;
/** The most pull requests listened to at once: each is a process, and GitHub limits an account's subscriptions. */
export const MAX_LISTENERS = 10;
/** How many failures in a row send a repository back to polling. */
export const FAILURES_TO_GIVE_UP = 3;
/** How long it stays there, in ms. */
export const GIVE_UP_MS = 10 * 60_000;

export type ListenSourceDeps = Readonly<{
  /** The code host's listener on one pull request. */
  listen: (url: string, listener: PullListener) => () => void;
  /** The open pull requests of runs, newest first. */
  pulls: () => readonly string[];
  /** Whether the pull requests of `repository` (`owner/name`) are to be listened to. */
  wants: (repository: string) => boolean;
  now: () => number;
  log: (line: string) => void;
}>;

type Report = (hints: readonly ChangeHint[]) => void;

/** What the source remembers: what stops each of its listeners, by address, which of them are attached, and by lower-cased repository the failures in a row and until when, and why, it has given up. */
type Memory = Readonly<{ listeners: Map<string, () => void>; attached: Set<string>; failures: Map<string, number>; givenUp: Map<string, Readonly<{ until: number; reason: string }>> }>;

export type ListenSource = Readonly<{
  /** Stops the listeners no longer wanted and starts the missing ones, whose hints go to `report`. */
  look(report: Report): void;
  /** How listening stands for each repository, lower-cased. */
  listening(): ReadonlyMap<string, Listening>;
  stop(): void;
}>;

/**
 * The source over the code host's listener.
 * @param deps the listener, the pull requests, which repositories are wanted, the clock and the log
 */
export function listenSource(deps: ListenSourceDeps): ListenSource {
  const memory: Memory = { listeners: new Map(), attached: new Set(), failures: new Map(), givenUp: new Map() };
  return {
    look: (report) => look({ deps, memory, report }),
    listening: () => listeningOf(deps, memory),
    stop: () => stopWhere(memory, () => true),
  };
}

type Looking = Readonly<{ deps: ListenSourceDeps; memory: Memory; report: Report }>;

/**
 * Matches the listeners to the pull requests wanted.
 * @param looking the deps, the memory and who takes the hints
 */
function look(looking: Looking): void {
  const { deps, memory } = looking;
  const wanted = new Set(wantedOf(deps, memory));
  stopWhere(memory, (url) => !wanted.has(url));
  for (const url of wanted) if (!memory.listeners.has(url)) start(looking, url);
}

/**
 * The repository of the pull request at `url`, lower-cased, or empty for an address that names none.
 * @param url the pull request's address
 */
const repositoryOf = (url: string): string => repositorySlugOf(url)?.toLowerCase() ?? "";

/**
 * Whether the repository is still given up.
 * @param memory what the source remembers
 * @param repository the repository, lower-cased
 * @param now the time
 */
const isGivenUp = (memory: Memory, repository: string, now: number): boolean => (memory.givenUp.get(repository)?.until ?? 0) > now;

/**
 * The pull requests to listen to now.
 * @param deps the pull requests, which are wanted and the clock
 * @param deps.pulls the open pull requests
 * @param deps.wants which repositories are listened to
 * @param deps.now the clock
 * @param memory the repositories given up
 */
function wantedOf({ pulls, wants, now }: ListenSourceDeps, memory: Memory): string[] {
  return pulls().filter((url) => parsePull(url) !== null && wants(repositoryOf(url)) && !isGivenUp(memory, repositoryOf(url), now())).slice(0, MAX_LISTENERS);
}

/**
 * Stops and forgets the listeners `matches` names.
 * @param memory what the source remembers
 * @param matches which pull requests' listeners
 */
function stopWhere(memory: Memory, matches: (url: string) => boolean): void {
  for (const [url, stop] of [...memory.listeners].filter(([held]) => matches(held))) {
    forget(memory, url);
    stop();
  }
}

/**
 * Forgets the listener on the pull request at `url`.
 * @param memory what the source remembers
 * @param url the pull request's address
 */
function forget(memory: Memory, url: string): void {
  memory.listeners.delete(url);
  memory.attached.delete(url);
}

/**
 * Listens to the pull request at `url`.
 * @param looking the deps, the memory and who takes the hints
 * @param url the pull request's address
 */
function start(looking: Looking, url: string): void {
  looking.memory.listeners.set(url, looking.deps.listen(url, heardBy(looking, url)));
}

/**
 * What is done with what the listener on `url` says.
 * @param looking the deps, the memory and who takes the hints
 * @param url the pull request's address
 */
function heardBy(looking: Looking, url: string): PullListener {
  const hint = (kind: "state" | "pull"): void => looking.report([{ kind, repo: repositorySlugOf(url) as string, number: Number(parsePull(url)?.number), sha: null }]);
  return {
    attached: () => {
      looking.memory.attached.add(url);
      recovered(looking.memory, repositoryOf(url));
      hint("state");
    },
    changed: hint,
    failed: (reason) => failed(looking, url, reason),
  };
}

/**
 * Ends the count of failures of a repository a listener attached to.
 * @param memory what the source remembers
 * @param repository the repository, lower-cased
 */
function recovered(memory: Memory, repository: string): void {
  memory.failures.delete(repository);
  memory.givenUp.delete(repository);
}

/**
 * Forgets the listener that ended, and gives its repository up after {@link FAILURES_TO_GIVE_UP} in a row.
 * @param looking the deps and the memory
 * @param looking.deps the clock and the log
 * @param looking.memory what the source remembers
 * @param url the pull request's address
 * @param reason why it ended
 */
function failed({ deps, memory }: Looking, url: string, reason: string): void {
  const repository = repositoryOf(url);
  forget(memory, url);
  const failures = (memory.failures.get(repository) ?? 0) + 1;
  memory.failures.set(repository, failures);
  if (failures < FAILURES_TO_GIVE_UP) return;
  memory.failures.delete(repository);
  memory.givenUp.set(repository, { until: deps.now() + GIVE_UP_MS, reason });
  deps.log(`change hints: gh event listen failed ${FAILURES_TO_GIVE_UP} times for ${repository}, which is polled for ${GIVE_UP_MS / 60_000} minutes: ${reason}`);
  stopWhere(memory, (held) => repositoryOf(held) === repository);
}

/**
 * How listening stands for each repository with an open pull request, or given up.
 * @param deps the pull requests and the clock
 * @param deps.pulls the open pull requests
 * @param deps.now the clock
 * @param memory the listeners and the repositories given up
 */
function listeningOf({ pulls, now }: ListenSourceDeps, memory: Memory): ReadonlyMap<string, Listening> {
  const urls = pulls();
  const repositories = new Set([...urls.map(repositoryOf), ...memory.givenUp.keys()]);
  return new Map([...repositories].map((repository) => {
    const open = urls.filter((url) => repositoryOf(url) === repository);
    const attached = open.filter((url) => memory.attached.has(url)).length;
    return [repository, { open: open.length, attached, failure: isGivenUp(memory, repository, now()) ? memory.givenUp.get(repository)!.reason : null }];
  }));
}
