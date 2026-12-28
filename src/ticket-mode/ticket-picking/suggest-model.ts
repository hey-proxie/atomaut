// @ts-check
/**
 * Advisory only: the suggestion is shown beside the batch's own choice, and the run starts on what the person queues, so nothing here chooses a model.
 */

import { existsSync, statSync } from "node:fs";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { OutcomeRecord } from "../outcomes/index.types.ts";
import { latestOutcomes, outcomesPath, readOutcomes } from "../outcomes/outcome-record.ts";
import { firstPassOf } from "../outcomes/rollup.ts";
import { repositoryOfProject } from "./project-repository.ts";
import type { Group, OutcomeLogCacheSlot, SharedKind, Suggestion, SuggestionInput, SuggestionView, SuggestOptions, TicketKind } from "./suggest-model.types.ts";

/** The repository named on the description's own `**Repository:** <repo>` line, which the board's ticket writers end a description with. */
const REPOSITORY_LINE = /^\*\*Repository:\*\*\s*`?([\w.-]+)`?\s*$/m;

/**
 * The better of two groups: the higher first-pass rate, then the larger sample. PURE.
 * @param first a group of runs
 * @param second another group of runs
 */
const better = (first: Group, second: Group): Group => {
  const byRate = first.passed * second.n - second.passed * first.n;
  if (byRate !== 0) return byRate > 0 ? first : second;
  return second.n > first.n ? second : first;
};

/**
 * The suggestion for a batch of tickets of `kinds`, from the outcome log's `records` (every line, or each run's latest), or null: when the tickets share no repository and label, or no model
 * and effort has `minSample` reviewed runs of a kind they share. PURE.
 * @param records the outcome log's records
 * @param kinds the kind of each ticket in the batch
 * @param options the options the suggestion is read with
 * @param options.minSample the fewest reviewed runs a group needs to be suggested
 */
export function suggestionOf(records: readonly OutcomeRecord[], kinds: readonly TicketKind[], options: SuggestOptions): Suggestion | null {
  const shared = sharedKind(kinds);
  return shared === null ? null : suggestionFor(records, shared, options);
}

/** The repository and labels every one of `kinds` shares, or null when they are not all in one known repository. PURE. */
function sharedKind(kinds: readonly TicketKind[]): SharedKind | null {
  const [first, ...rest] = kinds;
  if (first === undefined || first.repo === null || rest.some((kind) => kind.repo !== first.repo)) return null;
  return { repo: first.repo, labels: first.labels.filter((label) => rest.every(({ labels }) => labels.includes(label))) };
}

/** The suggestion for tickets of the `shared` kind, from the outcome log's `records`, or null when no model and effort has `minSample` reviewed runs of a label they share. PURE. */
function suggestionFor(records: readonly OutcomeRecord[], shared: SharedKind, { minSample }: SuggestOptions): Suggestion | null {
  const runs = latestOutcomes(records);
  const candidates = shared.labels.flatMap((label) => groupsOf(runs, shared.repo, label)).filter(({ n }) => n >= minSample);
  const [firstCandidate, ...otherCandidates] = candidates;
  if (firstCandidate === undefined) return null;
  return suggestionOfGroup(bestOf(firstCandidate, otherCandidates), shared.repo);
}

/** The best of `first` and each of `rest`, in turn. PURE. */
function bestOf(first: Group, rest: readonly Group[]): Group {
  let best = first;
  for (const group of rest) best = better(best, group);
  return best;
}

/**
 * The suggestion a best group makes for tickets in `repo`. PURE.
 * @param best the group the suggestion is read from
 * @param repository the repository the tickets are in
 */
function suggestionOfGroup(best: Group, repository: string): Suggestion {
  const firstPass = Math.round((100 * best.passed) / best.n);
  return {
    model: best.model, effort: best.effort, firstPass, n: best.n, label: best.label, repo: repository,
    reason: `${firstPass}% first-pass, n=${best.n}, on ${best.label} tickets in ${repository}`,
  };
}

/**
 * The reviewed runs of `label` in `repository`, by model and effort. A run the reviewer reviewed nothing of is left out, as the Outcomes view leaves it out of its rate, so the footer's rate and the view's agree on the same runs. PURE.
 * @param records the outcome log's records
 * @param repository the repository the runs are in
 * @param label the ticket label the runs carry
 */
function groupsOf(records: readonly OutcomeRecord[], repository: string, label: string): Group[] {
  const groups = new Map<string, Group>();
  for (const record of records) {
    if (!record.repos.includes(repository) || !record.labels.includes(label)) continue;
    countRun(groups, record, label);
  }
  return groups.values().toArray();
}

/**
 * Counts one run into its model and effort's group, unless the reviewer reviewed nothing of it.
 * @param groups the groups counted so far, by model and effort
 * @param record the run's record
 * @param label the ticket label the group is for
 */
function countRun(groups: Map<string, Group>, record: OutcomeRecord, label: string): void {
  const passed = firstPassOf(record);
  if (passed === null) return;
  const at = `${record.model}/${record.effort}`;
  const group = groups.get(at) ?? { model: record.model, effort: record.effort, label, passed: 0, n: 0 };
  group.n += 1;
  if (passed) group.passed += 1;
  groups.set(at, group);
}

/** The outcome log as last parsed, held in an object so the cache is shared state on purpose. */
const outcomeLogCache: OutcomeLogCacheSlot = { last: null };

/**
 * What `/api/suggestion` answers for `tickets`, read from the outcome log in `stateDir`. Throws, naming the line, when the log cannot be read: an unreadable log is an error, not "no suggestion". Tickets with no kind in common are not matched to any run, so the log is not read for them.
 * @param input what the suggestion is read for
 * @param input.stateDir the board's state folder, where the outcome log is
 * @param input.tickets the batch's tickets
 * @param input.clones the repositories cloned on this machine
 * @param input.minSample the fewest reviewed runs a group needs to be suggested
 */
export function suggestionView({ stateDir, tickets, clones, minSample }: SuggestionInput): SuggestionView {
  const shared = sharedKind(tickets.map((ticket) => kindOf(ticket, clones)));
  if (shared === null || shared.labels.length === 0) return { suggestion: null };
  return { suggestion: suggestionFor(outcomesAt(outcomesPath(stateDir)), shared, { minSample }) };
}

/**
 * The outcome log at `path`, parsed again only when its size or change time moved: the footer asks on each change of the selection, and the request thread answers every other read too.
 * A log that cannot be read throws each time, and is never kept.
 */
function outcomesAt(path: string): readonly OutcomeRecord[] {
  if (!existsSync(path)) return [];
  const { size, mtimeMs } = statSync(path);
  const cached = outcomeLogCache.last;
  if (cached?.path === path && cached.size === size && cached.mtimeMs === mtimeMs) return cached.records;
  const records = readOutcomes(path);
  outcomeLogCache.last = { path, size, mtimeMs, records };
  return records;
}

/**
 * A ticket's kind: the repository its project names, else the one its description's `**Repository:**` line names, as one of `clones`; and its labels' names. PURE.
 * @param ticket the ticket, with its project, description and labels
 * @param clones the repositories cloned on this machine
 */
export function kindOf(ticket: Pick<Ticket, "projectSummary" | "description" | "labels">, clones: readonly string[]): TicketKind {
  const named = REPOSITORY_LINE.exec(ticket.description)?.[1];
  const repository = repositoryOfProject(ticket.projectSummary ?? undefined, clones) ?? (named !== undefined && clones.includes(named) ? named : null);
  return { repo: repository, labels: (ticket.labels ?? []).map(({ name }) => name) };
}
