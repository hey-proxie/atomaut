// @ts-check
/**
 * The `gh-listen` source of change hints (HEY-287): one listener on each open pull request of a run, newest first, for the repositories no webhook serves. It needs no App, webhook or public address.
 *
 * EARLIER EVENTS ARE NOT REPLAYED, so each attach reads the pull request once. A listener that ends is started again at the next look, and after three failures in a row it is left alone for ten minutes: its whole repository when no listener there is
 * attached, so a refusal of the account or the repository is not retried for every pull request, and only its pull request when another is, so one that cannot be listened to stops no other. A listener that attached is no success until it has stayed.
 */
import { levelLine } from "../../lib/text/level-line.ts";
import type { PullListener } from "../../plugins/contracts/code-host.types.ts";
import { parsePull, repositorySlugOf } from "../board-view/pull-url.ts";
import { MAX_LISTENERS } from "./event-source.ts";
import type { Listening } from "./event-source.types.ts";
import type { ListenSourceDependencies, Memory, ListenSource, Looking } from "./listen-source.types.ts";
import type { UrlMatch } from "./listen-source.types.ts";

/** How often the listeners are matched to the open pull requests, in ms. */
export const LISTEN_LOOK_MS = 5_000;
/** How many failures in a row of one listener send it back to polling. */
export const FAILURES_TO_GIVE_UP = 3;
/** How long it stays there, in ms. */
export const GIVE_UP_MS = 10 * 60_000;
/** How long a refusal that waiting does not mend keeps a repository polled before it is asked again, in ms. */
export const REFUSED_GIVE_UP_MS = 24 * 60 * 60_000;
/** What a refusal says when the account does not have the feature at all: both, since another 403 may pass (HEY-364). */
const LASTING_REFUSAL = ["HTTP 403", "not enabled for this account"] as const;
/** How long a listener has to stay attached for its end not to count as one more failure in a row, in ms. */
export const STAYED_MS = 60_000;

/**
 * The source over the code host's listener.
 * @param dependencies the listener, the pull requests, which repositories are wanted, the clock and the log
 */
export function listenSource(dependencies: ListenSourceDependencies): ListenSource {
  const memory: Memory = { listeners: new Map(), attached: new Map(), failures: new Map(), givenUp: new Map(), refused: new Set() };
  return {
    look: (report) => look({ deps: dependencies, memory, report }),
    listening: () => listeningOf(dependencies, memory),
    stop: () => stopWhere(memory, () => true),
  };
}

/**
 * Matches the listeners to the pull requests wanted.
 * @param looking the deps, the memory and who takes the hints
 */
function look(looking: Looking): void {
  const { deps: dependencies, memory } = looking;
  const wanted = new Set(wantedOf(dependencies, memory));
  stopWhere(memory, (url) => !wanted.has(url));
  for (const url of wanted) if (!memory.listeners.has(url)) start(looking, url);
}

/**
 * The repository of the pull request at `url`, lower-cased, or empty for an address that names none.
 * @param url the pull request's address
 */
const repositoryOf = (url: string): string => repositorySlugOf(url)?.toLowerCase() ?? "";

/**
 * The pull requests to listen to now.
 * @param dependencies the pull requests, which are wanted and the clock
 * @param dependencies.pulls the open pull requests
 * @param dependencies.wants which repositories are listened to
 * @param dependencies.now the clock
 * @param memory the repositories given up
 */
function wantedOf({ pulls, wants, now }: ListenSourceDependencies, memory: Memory): string[] {
  return pulls().filter((url) => parsePull(url) !== null && wants(repositoryOf(url)) && [url, repositoryOf(url)].every((key) => givenUpReason(memory, key, now()) === null)).slice(0, MAX_LISTENERS);
}

/**
 * Why the repository or address `key` is still given up, or null when it is not.
 * @param memory what the source remembers
 * @param key a lower-cased repository, or a pull request's address
 * @param now the time
 */
function givenUpReason(memory: Memory, key: string, now: number): string | null {
  const held = memory.givenUp.get(key);
  return held !== undefined && held.until > now ? held.reason : null;
}

/**
 * Stops and forgets the listeners `matches` names.
 * @param memory what the source remembers
 * @param matches which pull requests' listeners
 */
function stopWhere(memory: Memory, matches: UrlMatch): void {
  const matching = [...memory.listeners].filter(([held]) => matches(held));
  for (const [url, stop] of matching) {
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
      attachedTo(looking, url);
      hint("state");
    },
    changed: hint,
    failed: (reason) => failed(looking, url, reason),
  };
}

/**
 * Keeps when the listener on `url` first attached, and ends the giving up of it and its repository.
 * @param looking the deps and the memory
 * @param looking.deps the clock
 * @param looking.memory what the source remembers
 * @param url the pull request's address
 */
function attachedTo({ deps: dependencies, memory }: Looking, url: string): void {
  if (!memory.attached.has(url)) memory.attached.set(url, dependencies.now());
  memory.givenUp.delete(url);
  memory.givenUp.delete(repositoryOf(url));
  memory.refused.delete(repositoryOf(url));
}

/**
 * Forgets the listener that ended, and gives it up after {@link FAILURES_TO_GIVE_UP} in a row, or at once for a refusal the whole account meets.
 * @param looking the deps and the memory
 * @param looking.deps the clock and the log
 * @param looking.memory what the source remembers
 * @param url the pull request's address
 * @param reason why it ended
 */
function failed({ deps: dependencies, memory }: Looking, url: string, reason: string): void {
  const failures = failuresOf(memory, url, dependencies.now());
  forget(memory, url);
  if (isLastingRefusal(reason) && !isListenedTo(memory, repositoryOf(url))) return giveUpRefused({ deps: dependencies, memory }, repositoryOf(url), reason);
  memory.failures.set(url, failures);
  if (failures < FAILURES_TO_GIVE_UP) return;
  memory.failures.delete(url);
  giveUp({ deps: dependencies, memory }, url, reason);
}

/** Whether `reason` says the feature is not there for the account, which ten minutes will not change. */
const isLastingRefusal = (reason: string): boolean => LASTING_REFUSAL.every((words) => reason.includes(words));

/** Whether `memory` holds an attached listener of `repository` now. */
const isListenedTo = (memory: Memory, repository: string): boolean => memory.attached.keys().some((held) => repositoryOf(held) === repository);

/**
 * Gives `repository` up for {@link REFUSED_GIVE_UP_MS}, and says so once: the next refusals stay silent until a listener has attached.
 * @param looking the deps and the memory
 * @param looking.deps the clock and the log
 * @param looking.memory what the source remembers
 * @param repository the lower-cased repository the account is refused
 * @param reason why its listener ended
 */
function giveUpRefused({ deps: dependencies, memory }: Pick<Looking, "deps" | "memory">, repository: string, reason: string): void {
  memory.givenUp.set(repository, { until: dependencies.now() + REFUSED_GIVE_UP_MS, reason });
  stopWhere(memory, (held) => repositoryOf(held) === repository);
  if (memory.refused.has(repository)) return;
  memory.refused.add(repository);
  dependencies.log(levelLine(`change hints: GitHub event subscriptions are not enabled for this account (HTTP 403), so ${repository} is polled, and asked again once a day`, "info"));
}

/**
 * How many times in a row the listener on `url` has now failed: one, when it had stayed attached.
 * @param memory what the source remembers
 * @param url the pull request's address
 * @param now the time
 */
function failuresOf(memory: Memory, url: string, now: number): number {
  const since = memory.attached.get(url);
  const isStayed = since !== undefined && now - since >= STAYED_MS;
  return isStayed ? 1 : (memory.failures.get(url) ?? 0) + 1;
}

/**
 * Gives up the repository of `url`, or `url` alone while another listener of the repository is attached.
 * @param looking the deps and the memory
 * @param looking.deps the clock and the log
 * @param looking.memory what the source remembers
 * @param url the pull request's address
 * @param reason why its listener ended
 */
function giveUp({ deps: dependencies, memory }: Pick<Looking, "deps" | "memory">, url: string, reason: string): void {
  const repository = repositoryOf(url);
  const isServed = isListenedTo(memory, repository);
  const given = isServed ? url : repository;
  memory.givenUp.set(given, { until: dependencies.now() + GIVE_UP_MS, reason });
  dependencies.log(`change hints: gh event listen failed ${FAILURES_TO_GIVE_UP} times in a row, so ${given} is polled for ${GIVE_UP_MS / 60_000} minutes: ${reason}`);
  if (!isServed) stopWhere(memory, (held) => repositoryOf(held) === repository);
}

/**
 * How listening stands for each repository with an open pull request, or given up.
 * @param dependencies the pull requests and the clock
 * @param dependencies.pulls the open pull requests
 * @param dependencies.now the clock
 * @param memory the listeners and what is given up
 */
function listeningOf({ pulls, now }: ListenSourceDependencies, memory: Memory): ReadonlyMap<string, Listening> {
  const urls = pulls();
  const repositories = new Set([...urls.map(repositoryOf), ...memory.givenUp.keys().filter((key) => parsePull(key) === null)]);
  return new Map([...repositories].map((repository) => {
    const open = urls.filter((url) => repositoryOf(url) === repository);
    const attached = open.filter((url) => memory.attached.has(url)).length;
    const failure = [repository, ...open].map((key) => givenUpReason(memory, key, now())).find((reason) => reason !== null) ?? null;
    return [repository, { open: open.length, attached, failure }];
  }));
}
