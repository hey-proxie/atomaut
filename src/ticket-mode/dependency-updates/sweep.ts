// @ts-check
// module: the board's sweep that turns a Dependabot major, or a group that stays red, into a ticket by the writer path (A11-255)
//
// EACH TICK, for each repository the board serves, it reads the open pull requests the dependency bot opened (`openDependencyPulls`, which filters by author) and sorts each (`classifyDependencyPull`):
//  - a MAJOR is asked for once, keyed by repository, package and major (`majorKey`);
//  - a GROUP is read for its checks (`red-group.ts`). Red with nothing required pending, the first time at a head, its failed jobs are rerun once and the head is recorded; red again at that head, a ticket is asked for, keyed by
//    pull request and head (`redGroupKey`), naming each failing job and its error lines; green clears the record.
// A request is `queueWriter`, the entry point `POST /api/writer` uses: a quick writer run, so the ticket is made by the writer path and never by a worker (`request.ts`). The key is recorded `requested` BEFORE the run is queued,
// so two ticks never ask twice, and when the run ends with exactly one ticket the sweep queues that ticket as `POST /api/queue` does (`settle.ts`). A tick never overlaps another. The file is `filed.ts`'s. A `failed` entry of a major or a group that is no longer open is removed, for a repository that could be listed (HEY-27).
import type { DependencyPull } from "../../plugins/contracts/code-host.ts";
import { classifyDependencyPull, majorKey, redGroupKey, type MajorUpdate } from "./classify.ts";
import { due, firstLine, releaseOf, sayOnce, type DependencySweepDeps, type SweepContext } from "./context.ts";
import { attempt } from "../../lib/attempt.ts";
import { loadState, saveState, type DependencyState, type Entry } from "./filed.ts";
import { watchGroup } from "./red-group.ts";
import { requestTicket, type Filing, type TicketRequest } from "./request.ts";
import { settleRequests } from "./settle.ts";
import { majorRequest } from "./ticket-request.ts";

export { MAX_ATTEMPTS, RETRY_MS, SLOW_RETRY_MS, type DependencySweepDeps } from "./context.ts";

/** The sweep: call it on the feedback cadence. It never throws for a read that failed; it says why and tries again next tick. */
export function dependencyUpdateSweep(deps: DependencySweepDeps): () => Promise<void> {
  const memory = { said: new Set<string>(), sequence: 0 };
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      await sweepOnce(deps, memory);
    } finally {
      running = false;
    }
  };
}

async function sweepOnce(deps: DependencySweepDeps, memory: SweepContext["memory"]): Promise<void> {
  const read = attempt(() => loadState(deps.statePath));
  if (!read.ok) {
    sayOnce({ deps, memory }, `dependency updates: ${deps.statePath} cannot be read (${firstLine(read.error)}), so no ticket is asked for: fix or delete it`);
    return;
  }
  const state = read.value;
  const commit = (): void => saveState(deps.statePath, state);
  const record = (key: string, entry: Entry): void => {
    state.tickets[key] = entry;
  };
  const recordRerun = (recorded: string, head: string): void => {
    state.reruns[recorded] = head;
    commit();
  };
  const forgetReruns = (recorded: readonly string[]): void => {
    for (const each of recorded) delete state.reruns[each];
    if (recorded.length > 0) commit();
  };
  const ctx: SweepContext = { deps, state, commit, memory, record, recordRerun, forgetReruns };
  await settleRequests(ctx);
  if (deps.codeHost.openDependencyPulls === undefined) {
    sayOnce(ctx, "dependency updates: the code host cannot list the dependency bot's pull requests, so none becomes a ticket");
    return;
  }
  // Everything but asking goes on while the team is unknown: reruns, the forgetting of closed pull requests and the logs are not the team's.
  const filing = await filingOf(ctx);
  let full = false;
  const ask = async (request: TicketRequest): Promise<void> => {
    const repository = repositoryOf(ctx, request);
    if (full || filing === null || repository === null) return;
    // A writer run waits for no Pause (a person just asked for it), but the sweep's has no person: while the board is paused it asks for nothing.
    if (deps.store.get().paused) sayOnce(ctx, "dependency updates: the queue is paused, so no dependency ticket is asked for until it is resumed");
    full = deps.store.get().paused || !(await requestTicket(ctx, { ...request, repository }, filing));
  };
  await askOwnRequests(ctx, ask);
  const self = (await deps.codeHost.readOwnLogin()) ?? "";
  const repositories = repositoriesOf(ctx);
  for (const repository of repositories) {
    const pulls = await deps.codeHost.openDependencyPulls(repository);
    if (pulls === null) sayOnce(ctx, `dependency updates: ${repository}'s pull requests could not be listed, so the next sweep asks again`);
    else await sweepRepository(ctx, ask, { repository, pulls, self });
  }
}

/** The requests the board makes of its own accord (the watchdog's defect hours, the fixes of checks red on main): each key that has no entry yet, or whose failed entry is due again, is asked for. */
async function askOwnRequests({ deps, state }: SweepContext, ask: (request: TicketRequest) => Promise<void>): Promise<void> {
  for (const request of deps.requests?.(state.tickets) ?? []) if (due(state.tickets[request.key], deps.now(), releaseOf(deps))) await ask(request);
}

/**
 * Where every request of this sweep is filed: the team of `tickets.dependencyEpic`, the epic each dependency ticket relates to, read from the tracker once per sweep so a rename or a move follows the epic. The writer is
 * never left to infer a team (A11-267), so while the setting is unset, or the epic cannot be read, or has no team, nothing is asked for (the rest of the sweep goes on): the reason is said once through `ctx`, and an epic
 * that could not be read is tried again by the next sweep. Null in that case. No other ticket stands in for an unset one (HEY-8).
 */
async function filingOf(ctx: SweepContext): Promise<Filing | null> {
  const epic = ctx.deps.dependencyEpic;
  if (epic !== null) return filingByEpic(ctx, epic);
  sayOnce(ctx, "dependency updates: tickets.dependencyEpic is not set, so no board ticket is asked for: set it to the key of the epic that dependency work belongs to, or run `agent-org doctor --fix`, which creates it, and restart the board");
  return null;
}

/** The filing the ticket `epic` gives, or null when the tracker cannot say its team, which `ctx` says once. */
async function filingByEpic(ctx: SweepContext, epic: string): Promise<Filing | null> {
  try {
    const ticket = await ctx.deps.source.read(epic);
    if (ticket === null) return noTeam(ctx, epic, "the tracker has no such ticket");
    return typeof ticket.team === "string" && ticket.team !== "" ? { team: ticket.team, epic } : noTeam(ctx, epic, "it names no team");
  } catch (err) {
    return noTeam(ctx, epic, firstLine(err));
  }
}

/** Says once through `ctx` that the team of `epic` is not known and `why`, and answers null: there is nowhere to file. */
function noTeam(ctx: SweepContext, epic: string, why: string): null {
  sayOnce(ctx, `dependency updates: the team of ${epic} is not known (${why}), so no dependency ticket is asked for until it is`);
  return null;
}

/** The repository `request` concerns: its own, or `tickets.toolRepository` for a defect of the tool. Null, and said once through `ctx`, while that is unset. */
function repositoryOf(ctx: SweepContext, request: TicketRequest): string | null {
  const repository = request.repository ?? ctx.deps.toolRepository;
  if (repository === null) sayOnce(ctx, "dependency updates: tickets.toolRepository is not set, so no ticket is asked for a defect of the tool itself (a watchdog restart or an unrouted wait)");
  return repository;
}

/** The repositories to watch. A host that cannot name them (the reviewer gate is not loaded) is said once, and watches none. */
function repositoriesOf(ctx: SweepContext): readonly string[] {
  try {
    return ctx.deps.repositories();
  } catch (err) {
    sayOnce(ctx, `dependency updates: the repositories to watch cannot be named (${firstLine(err)}), so no dependency ticket is asked for`);
    return [];
  }
}

/** One repository's open pull requests: each is skipped, asked for as a major, or watched as a group. */
async function sweepRepository(ctx: SweepContext, ask: (request: TicketRequest) => Promise<void>, { repository, pulls, self }: Readonly<{ repository: string; pulls: readonly DependencyPull[]; self: string }>): Promise<void> {
  ctx.forgetReruns(closedReruns(ctx.state, repository, pulls));
  forgetGoneFailures(ctx, repository, pulls);
  for (const pull of pulls) {
    const update = classifyDependencyPull(pull);
    if (update.kind === "skip") sayOnce(ctx, `dependency updates: ${pull.url} is left alone: ${update.reason}`);
    else if (update.kind === "major") await askMajor(ctx, ask, { repository, pull, update });
    else await watchGroup(ctx, ask, { repository, pull, group: update.group, self });
  }
}

/** The key of a major that has no entry yet, or whose failed entry is due again, is asked for. */
async function askMajor({ deps, state }: SweepContext, ask: (request: TicketRequest) => Promise<void>, { repository, pull, update }: Readonly<{ repository: string; pull: DependencyPull; update: MajorUpdate }>): Promise<void> {
  const key = majorKey(repository, update);
  if (due(state.tickets[key], deps.now(), releaseOf(deps))) await ask({ key, repository, request: (team, epic) => majorRequest({ team, epic, repository, url: pull.url, headRefName: pull.headRefName, body: pull.body, update }) });
}

/** Removes from the state of `ctx` the failed entries of `repository`'s pull requests that are gone from `open`, says each and writes the file: nothing would ever ask for them again. */
function forgetGoneFailures(ctx: SweepContext, repository: string, open: readonly DependencyPull[]): void {
  const { deps, state, commit } = ctx;
  const gone = goneFailures(state, repository, open);
  for (const key of gone) {
    delete state.tickets[key];
    deps.log(`dependency updates: ${key} retired: its pull request is no longer open`);
  }
  if (gone.length > 0) commit();
}

/** The keys in `state` of the failed entries of a major or a group of `repository` that no pull request in `open` has: a group's is its number at the head it was red at. The board's own requests have keys of other forms. PURE. */
function goneFailures(state: DependencyState, repository: string, open: readonly DependencyPull[]): string[] {
  const live = new Set(open.flatMap((pull) => keysOf(repository, pull)));
  const ofPulls = (key: string): boolean => key.startsWith(`${repository}:`) || key.startsWith(`${repository}#`);
  return Object.entries(state.tickets).flatMap(([key, entry]) => (entry.state === "failed" && ofPulls(key) && !live.has(key) ? [key] : []));
}

/** The keys the open `pull` of `repository` can be asked for under: its number and head, and its package and major when it is a major. PURE. */
function keysOf(repository: string, pull: DependencyPull): string[] {
  const update = classifyDependencyPull(pull);
  const atHead = redGroupKey(repository, pull.number, pull.headSha);
  return update.kind === "major" ? [atHead, majorKey(repository, update)] : [atHead];
}

/** The reruns recorded for pull requests of `repository` that are no longer open, to be forgotten, so a pull request number never carries a record into another life. PURE. */
function closedReruns(state: DependencyState, repository: string, open: readonly DependencyPull[]): string[] {
  const live = new Set(open.map(({ number }) => `${repository}#${number}`));
  return Object.keys(state.reruns).filter((recorded) => recorded.startsWith(`${repository}#`) && !live.has(recorded));
}
