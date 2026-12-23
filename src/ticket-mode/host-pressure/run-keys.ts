// @ts-check
/**
 * What kind each live run is, by the unit its scope is named after (HEY-143): `run:<role>:<repo>/<label>`, one for each of its ticket's labels, since a ticket's kind is one of its labels in its repository
 * (`suggest-model.ts`). The role is what the board starts. A run of the board's own has no ticket, so its key is its role alone. PURE.
 */
import { isCheckRun } from "../after-merge/verify.ts";
import { herdrName } from "../pool-herdr.ts";
import type { Entry, Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { reposOfEntry } from "../repo-holds/holds.ts";
import { kindOf } from "../suggest-model.ts";

/** What the keys are read from: the queue, the repositories this machine has, whether it plans (a ticket with a plan to make is then on a planning run), and the keys of each reviewer started, by its unit. */
export type KeySource = Readonly<{ queue: Queue; clones: readonly string[]; plans: boolean; reviewers?: ReadonlyMap<string, readonly string[]> }>;

/** The keys of the run whose scope is named after `unit`, as `source` knows it, or none when the queue names no such run. A batch is one run, of its first ticket's kind. PURE. */
export function runKeysOf(source: KeySource, unit: string): string[] {
  const { queue, clones } = source;
  const entry = queue.entries.find((each) => runUnitName(each.batch ?? each.ticket.key) === unit);
  if (entry !== undefined) return ticketRunKeys(roleOf(entry, source), entry, clones);
  const writer = (queue.writers ?? []).map(writerKey).find(([of]) => of === unit);
  return writer?.[1] ?? [...(source.reviewers?.get(unit) ?? publishKeys(queue, unit))];
}

/** The entry fields a run's repository is read from. */
export type KeyedEntry = Pick<Entry, "ticket" | "plannedRepo" | "projectRepo" | "repos" | "paths" | "stepPaths">;

/**
 * The keys of a run of `role` on `entry`, in one of the repositories `clones` (HEY-172). The repository is the first clone the board placed the entry in (planned, project, worktrees, plan paths),
 * else the one its ticket names; the labels are the ticket's. PURE.
 */
export function ticketRunKeys(role: string, entry: KeyedEntry, clones: readonly string[]): string[] {
  const { repo, labels } = kindOf(entry.ticket, clones);
  const of = reposOfEntry({ ...entry, repos: entry.repos ?? [] }).find((placed) => clones.includes(placed)) ?? repo ?? "unknown";
  return labels.length === 0 ? [`run:${role}:${of}`] : labels.map((label) => `run:${role}:${of}/${label}`);
}

/** Whether the run of `entry` is the deciding agent's round of a stand-off (HEY-284): short work, unlike a worker's round. PURE. */
export const isDecidingRound = (entry: Entry): boolean => entry.talk !== true && entry.review !== undefined && entry.standoff?.stage === "planner";

/** The role the board starts the run of `entry` as, on a board that `plans` or not. PURE. */
export function roleOf(entry: Entry, { plans }: Pick<KeySource, "plans">): string {
  if (entry.talk === true) return "talk";
  if (entry.review !== undefined) return isDecidingRound(entry) ? "decide" : "round";
  return entry.plan !== undefined && plans ? "plan" : "worker";
}

/** The keys the peaks of the publish run are kept under, which admission asks by too. */
export const PUBLISH_KEYS: readonly string[] = ["run:publish"];

/** The role the board starts the new-ticket or check run `run` as. PURE. */
export const writerRole = (run: WriterRun): string => (isCheckRun(run.mode) ? "verifier" : "writer");

/** The keys the peaks of the runs of `role` with no ticket are kept under. PURE. */
export const roleRunKeys = (role: string): string[] => [`run:${role}`];

/** The unit of the new-ticket or check run `run`, and its key. PURE. */
const writerKey = (run: WriterRun): readonly [string, string[]] => [runUnitName(herdrName(`writer-${run.id}`)), roleRunKeys(writerRole(run))];

/** The publish run's key when `unit` is that of the queue's `publish` run, else none. PURE. */
function publishKeys({ publish }: Queue, unit: string): string[] {
  return publish !== undefined && runUnitName(herdrName(`publish-${publish.id}`)) === unit ? [...PUBLISH_KEYS] : [];
}
