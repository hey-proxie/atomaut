// @ts-check
import { attempt } from "../../lib/attempt.ts";
import type { DependencyPull } from "../../plugins/contracts/code-host.types.ts";
import type { Ticket } from "../ticket-source/source.ts";
import { classifyDependencyPull, majorKey, redGroupKey } from "./classify.ts";
import { firstLine, isDue, releaseOf, sayOnce } from "./context.ts";
import type { DependencySweepDependencies, SweepContext } from "./context.types.ts";
import { loadState, saveState } from "./filed.ts";
import type { DependencyState, Entry } from "./filed.types.ts";
import { watchGroup } from "./red-group.ts";
import { requestTicket } from "./request.ts";
import type { AskForTicket, Filing, TicketRequest } from "./request.types.ts";
import { settleRequests } from "./settle.ts";
import type { ListedRepository } from "./sweep.types.ts";
import type { ContextInit, DependencySweep, ListingHost, MajorPull, RepositoryPulls, StateAndCommit, SweepRelease } from "./sweep.types.ts";
import { majorRequest } from "./ticket-request.ts";
export { MAX_ATTEMPTS, RETRY_MS, SLOW_RETRY_MS } from "./context.ts";


/**
 * The sweep: call it on the feedback cadence. It never throws for a read that failed; it says why and tries again next tick.
 *
 * @param dependencies the sweep's dependencies: the code host, the tracker, the board's store and the state file
 */
export function dependencyUpdateSweep(dependencies: DependencySweepDependencies): DependencySweep {
  const memory = { said: new Set<string>(), sequence: 0 };
  let isRunning = false;
  return async () => {
    if (isRunning) return;
    isRunning = true;
    await sweepThenRelease(dependencies, memory, () => {
      isRunning = false;
    });
  };
}

async function sweepThenRelease(dependencies: DependencySweepDependencies, memory: SweepContext["memory"], release: SweepRelease): Promise<void> {
  try {
    await sweepOnce(dependencies, memory);
  } finally {
    release();
  }
}

/**
 * Everything but asking goes on while the team is unknown: reruns, the forgetting of closed pull requests and the logs are not the team's.
 * A request's key is recorded as requested before its run is queued, so two ticks never ask twice, and a ticket is made by the writer path, never by a worker.
 * A writer run waits for no Pause (a person just asked for it), but the sweep's has no person: while the board is paused it asks for nothing.
 *
 * @param dependencies the sweep's dependencies
 * @param memory what the sweep has said once, so it says each thing once
 */
async function sweepOnce(dependencies: DependencySweepDependencies, memory: SweepContext["memory"]): Promise<void> {
  const context = contextOf(dependencies, memory);
  if (context === null) return;
  await settleRequests(context);
  if (!canListPulls(dependencies.codeHost)) {
    sayOnce(context, "dependency updates: the code host cannot list the dependency bot's pull requests, so none becomes a ticket");
    return;
  }
  const ask = askerOf(context, await filingOf(context));
  await askOwnRequests(context, ask);
  await sweepRepositories(context, ask, dependencies.codeHost);
}

/** Whether `codeHost` can list the dependency bot's pull requests, which the contract leaves optional. */
function canListPulls(codeHost: DependencySweepDependencies["codeHost"]): codeHost is ListingHost {
  return codeHost.openDependencyPulls !== undefined;
}

function contextOf(dependencies: DependencySweepDependencies, memory: SweepContext["memory"]): SweepContext | null {
  const read = attempt(() => loadState(dependencies.statePath));
  if (!read.ok) {
    sayOnce({ deps: dependencies, memory }, `dependency updates: ${dependencies.statePath} cannot be read (${firstLine(read.error)}), so no ticket is asked for: fix or delete it`);
    return null;
  }
  return contextWith({ deps: dependencies, memory, state: read.value });
}

function contextWith(init: ContextInit): SweepContext {
  const { deps, memory, state } = init;
  const commit = (): void => saveState(deps.statePath, state);
  const record = (key: string, entry: Entry): void => {
    state.tickets[key] = entry;
  };
  return { deps, state, commit, memory, record, ...rerunsOf({ state, commit }) };
}

function rerunsOf(init: StateAndCommit): Pick<SweepContext, "recordRerun" | "forgetReruns"> {
  const { state, commit } = init;
  const recordRerun = (recorded: string, head: string): void => {
    state.reruns[recorded] = head;
    commit();
  };
  const forgetReruns = (recorded: readonly string[]): void => {
    for (const each of recorded) Reflect.deleteProperty(state.reruns, each);
    if (recorded.length > 0) commit();
  };
  return { recordRerun, forgetReruns };
}

function askerOf(context: SweepContext, filing: Filing | null): AskForTicket {
  const { deps } = context;
  let isFull = false;
  return async (request) => {
    const repository = repositoryOf(context, request);
    if (isFull || filing === null || repository === null) return;
    if (deps.store.get().paused) sayOnce(context, "dependency updates: the queue is paused, so no dependency ticket is asked for until it is resumed");
    isFull = deps.store.get().paused || !(await requestTicket(context, { ...request, repository }, filing));
  };
}

async function sweepRepositories(context: SweepContext, ask: AskForTicket, codeHost: ListingHost): Promise<void> {
  const self = (await codeHost.readOwnLogin()) ?? "";
  const repositories = repositoriesOf(context);
  for (const repository of repositories) await sweepListed(context, ask, { repository, codeHost, self });
}

/** Lists the dependency pull requests of one repository and sweeps them; a list that cannot be read is told to the rule of repeated reads. The sweep is `context`, `ask` files a request, and `codeHost` lists the `repository` as `self`. */
async function sweepListed(context: SweepContext, ask: AskForTicket, { repository, codeHost, self }: ListedRepository): Promise<void> {
  const pulls = await codeHost.openDependencyPulls(repository);
  const key = `dependency-pulls ${repository}`;
  if (pulls === null) return context.deps.reads.missed({ key, service: "github", words: `dependency updates: ${repository}'s pull requests could not be listed, so the next sweep asks again`, undone: "dependency pull requests are not looked at" });
  context.deps.reads.answered(key);
  await sweepRepository(context, ask, { repository, pulls, self });
}

/**
 * The requests the board makes of its own accord (the watchdog's defect hours, the fixes of checks red on main): each key that has no entry yet, or whose failed entry is due again, is asked for.
 *
 * @param context the sweep's context, with its dependencies and state
 * @param context.deps the sweep's dependencies, read for the requests the board makes
 * @param context.state the sweep's state: the tickets on record
 * @param ask files one request for a ticket
 */
async function askOwnRequests({ deps, state }: SweepContext, ask: AskForTicket): Promise<void> {
  const requests = deps.requests?.(state.tickets) ?? [];
  for (const request of requests) if (isDue(state.tickets[request.key], deps.now(), releaseOf(deps))) await ask(request);
}

/**
 * Where every request of this sweep is filed: the team of `tickets.dependencyEpic`, the epic each dependency ticket relates to, read from the tracker once per sweep so a rename or a move follows the epic. The writer is
 * never left to infer a team, so while the setting is unset, or the epic cannot be read, or has no team, nothing is asked for (the rest of the sweep goes on): the reason is said once through `context`, and an epic
 * that could not be read is tried again by the next sweep. Null in that case. No other ticket stands in for an unset one.
 */
async function filingOf(context: SweepContext): Promise<Filing | null> {
  const epic = context.deps.dependencyEpic;
  if (epic !== null) return filingByEpic(context, epic);
  sayOnce(context, "dependency updates: tickets.dependencyEpic is not set, so no board ticket is asked for: set it to the key of the epic that dependency work belongs to, or run `atomaut doctor --fix`, which creates it, and restart the board");
  return null;
}

/** The filing the ticket `epic` gives, or null when the tracker cannot say its team, which `context` says once. */
async function filingByEpic(context: SweepContext, epic: string): Promise<Filing | null> {
  try {
    return filingFromTicket(context, epic, await context.deps.source.read(epic));
  } catch (error) {
    return noTeam(context, epic, firstLine(error));
  }
}

function filingFromTicket(context: SweepContext, epic: string, ticket: Ticket | null): Filing | null {
  if (ticket === null) return noTeam(context, epic, "the tracker has no such ticket");
  return typeof ticket.team === "string" && ticket.team !== "" ? { team: ticket.team, epic } : noTeam(context, epic, "it names no team");
}

/** Says once through `context` that the team of `epic` is not known and `why`, and answers null: there is nowhere to file. */
function noTeam(context: SweepContext, epic: string, why: string): null {
  sayOnce(context, `dependency updates: the team of ${epic} is not known (${why}), so no dependency ticket is asked for until it is`);
  return null;
}

/** The repository `request` concerns: its own, or `tickets.toolRepository` for a defect of the tool. Null, and said once through `context`, while that is unset. */
function repositoryOf(context: SweepContext, request: TicketRequest): string | null {
  const repository = request.repository ?? context.deps.toolRepository;
  if (repository === null) sayOnce(context, "dependency updates: tickets.toolRepository is not set, so no ticket is asked for a defect of the tool itself (a watchdog restart or an unrouted wait)");
  return repository;
}

/**
 * The repositories to watch. A host that cannot name them (the reviewer gate is not loaded) is said once, and watches none.
 *
 * @param context the sweep's context, which says the failure once
 */
function repositoriesOf(context: SweepContext): readonly string[] {
  try {
    return context.deps.repositories();
  } catch (error) {
    sayOnce(context, `dependency updates: the repositories to watch cannot be named (${firstLine(error)}), so no dependency ticket is asked for`);
    return [];
  }
}

/**
 * One repository's open pull requests: each is skipped, asked for as a major, or watched as a group.
 *
 * @param context the sweep's context
 * @param ask files one request for a ticket
 * @param scope one repository's open dependency pull requests, and the login the sweep runs as
 * @param scope.repository the repository the pull requests belong to
 * @param scope.pulls its open pull requests that the dependency bot opened
 * @param scope.self the login of the board's own account on the code host
 */
async function sweepRepository(context: SweepContext, ask: AskForTicket, { repository, pulls, self }: RepositoryPulls): Promise<void> {
  context.forgetReruns(closedReruns(context.state, repository, pulls));
  forgetGoneFailures(context, repository, pulls);
  for (const pull of pulls) {
    const update = classifyDependencyPull(pull);
    if (update.kind === "skip") sayOnce(context, `dependency updates: ${pull.url} is left alone: ${update.reason}`);
    else if (update.kind === "major") await askMajor(context, ask, { repository, pull, update });
    else await watchGroup(context, ask, { repository, pull, group: update.group, self });
  }
}

/**
 * The key of a major that has no entry yet, or whose failed entry is due again, is asked for.
 *
 * @param context the sweep's context, with its dependencies and state
 * @param context.deps the sweep's dependencies, read for the major's repository
 * @param context.state the sweep's state: the tickets on record
 * @param ask files one request for a ticket
 * @param scope the update classified as a major, with the pull request that carries it
 * @param scope.repository the repository the pull request is in
 * @param scope.pull the dependency pull request that carries the update
 * @param scope.update the update, classified as a major
 */
async function askMajor({ deps, state }: SweepContext, ask: AskForTicket, { repository, pull, update }: MajorPull): Promise<void> {
  const key = majorKey(repository, update);
  if (isDue(state.tickets[key], deps.now(), releaseOf(deps))) await ask({ key, repository, request: (team, epic) => majorRequest({ team, epic, repository, url: pull.url, headRefName: pull.headRefName, body: pull.body, update }) });
}

/** Removes from the state of `context` the failed entries of `repository`'s pull requests that are gone from `open`, says each and writes the file: nothing would ever ask for them again. */
function forgetGoneFailures(context: SweepContext, repository: string, open: readonly DependencyPull[]): void {
  const { deps, state, commit } = context;
  const gone = goneFailures(state, repository, open);
  for (const key of gone) {
    Reflect.deleteProperty(state.tickets, key);
    deps.log(`dependency updates: ${key} retired: its pull request is no longer open`);
  }
  if (gone.length > 0) commit();
}

/** The keys in `state` of the failed entries of a major or a group of `repository` that no pull request in `open` has: a group's is its number at the head it was red at. The board's own requests have keys of other forms. PURE. */
function goneFailures(state: DependencyState, repository: string, open: readonly DependencyPull[]): string[] {
  const live = new Set(open.flatMap((pull) => keysOf(repository, pull)));
  const isOfPulls = (key: string): boolean => key.startsWith(`${repository}:`) || key.startsWith(`${repository}#`);
  return Object.entries(state.tickets).flatMap(([key, entry]) => (entry.state === "failed" && isOfPulls(key) && !live.has(key) ? [key] : []));
}

/** The keys the open `pull` of `repository` can be asked for under: its number and head, and its package and major when it is a major. PURE. */
function keysOf(repository: string, pull: DependencyPull): string[] {
  const update = classifyDependencyPull(pull);
  const atHead = redGroupKey(repository, pull.number, pull.headSha);
  return update.kind === "major" ? [atHead, majorKey(repository, update)] : [atHead];
}

/**
 * The reruns recorded for pull requests of `repository` that are no longer open, to be forgotten, so a pull request number never carries a record into another life. PURE.
 *
 * @param state the sweep's state, with the reruns on record
 * @param repository the repository whose reruns are kept
 * @param open the repository's open pull requests
 */
function closedReruns(state: DependencyState, repository: string, open: readonly DependencyPull[]): string[] {
  const live = new Set(open.map(({ number }) => `${repository}#${number}`));
  return Object.keys(state.reruns).filter((recorded) => recorded.startsWith(`${repository}#`) && !live.has(recorded));
}
