/**
 * The gate's hot polling reads, moved to REST with `If-None-Match` where a validator can answer them, read only where something changed, and held to a per-tick budget of GraphQL points.
 */
import { existsSync } from "node:fs";
import { stateEntryPath } from "../host/host-config.ts";
import { conditionalReader } from "../trace/publish.ts";
import type { Ask, Validators } from "../trace/conditional-github-reads.types.ts";

export const REST_CONDITIONAL_MARKER = "gate-rest-conditional";
/** Where the kept ETags live between ticks: a directory of its own, so the trace publisher's store is never read as the gate's. */
export const GATE_VALIDATORS_DIR = "gate-conditional";

/**
 * A tick may spend this many GraphQL points before the rest of its reads are refused. It is 60 because the scheduler account spent about 74% of its 5,000-point hour, so a higher cap has no pool to pay for it.
 */
export const TICK_POINTS_CAP = 60;

/**
 * Is the REST path on? The marker is read at the start of each tick, so a change takes effect on the next one and never mid-tick.
 * The flag is a marker file, so `touch` turns the REST path on and `rm` turns it off with no unit-file edit, and the gate makes its usual reads while the marker is absent.
 * @param path the marker file, in the state directory by default
 * @param exists the test that the file is there, `existsSync` by default
 */
export function restConditionalOn(path: string = stateEntryPath(REST_CONDITIONAL_MARKER), exists: (p: string) => boolean = existsSync) {
  return exists(path);
}

/**
 * GETs that send the ETag they were last given and answer a 304 from the value kept with it, for ONE tick. This does not write the store it is given.
 * @param given the store, the GET to make and the time of the tick
 * @param given.held the store the caller loads with `readValidators` and saves with `saveValidators`
 * @param given.ask the function that makes one GET, given a path and the ETag it was last given
 * @param given.now the time the kept answers are read against
 */
export function conditionalGate({ held, ask, now }: { held: Validators; ask: Ask; now: number; }) {
  return conditionalReader({ held, ask, now });
}

/** What a tick has seen of each open pull request: the head it was read at and the `updatedAt` it carried. */
export type Seen = Map<number, { headRefOid: string; updatedAt: string; }>;

export const seenOf = (prs: readonly { number: number; headRefOid: string; updatedAt: string; }[]): Seen =>
  new Map(prs.map((pr) => [pr.number, { headRefOid: pr.headRefOid, updatedAt: pr.updatedAt }]));

/**
 * The pull requests whose detail must be read again. One whose head AND `updatedAt` both match the last tick's is unchanged, and its
 * kept detail is still true. A pull request not seen before is read.
 * @param prs the open pull requests this tick read
 * @param seen what the last tick saw of each, as `seenOf` gives it
 */
export function partitionUnchanged<T extends { number: number; headRefOid: string; updatedAt: string; }>(prs: readonly T[], seen: Seen) {
  const reread: T[] = [];
  const unchanged: T[] = [];
  for (const pr of prs) {
    (unchangedSince(pr, seen) ? unchanged : reread).push(pr);
  }
  return { reread, unchanged };
}

function unchangedSince(pr: { number: number; headRefOid: string; updatedAt: string; }, seen: Seen): boolean {
  const last = seen.get(pr.number);
  return last !== undefined && last.headRefOid === pr.headRefOid && last.updatedAt === pr.updatedAt;
}

export type BudgetSummary = { total: number; cap: number; byCause: Record<string, number>; };

/**
 * The tick's GraphQL points. `spend` charges a read to its cause and returns true, or refuses it and charges nothing when it would pass the
 * cap; a caller that gets `false` stops the reads it has not yet made. The cap is a guard, not a measurement: each caller's points are its own estimates, checked against the gate-budget lines in a live one-hour measurement.
 * @param options the budget's settings
 * @param options.cap the most points the tick may spend, `TICK_POINTS_CAP` by default
 */
export function budgetOf({ cap = TICK_POINTS_CAP }: { cap?: number; } = {}) {
  const tally = new Tally();
  return {
    spend: (cause: string, points: number): boolean => tally.charge({ cap, cause, points }),
    exhausted: (): boolean => tally.total() >= cap,
    summary: (): BudgetSummary => ({ total: tally.total(), cap, byCause: tally.byCause() }),
  };
}

class Tally {
  #total = 0;
  readonly #byCause = new Map<string, number>();

  charge({ cap, cause, points }: { cap: number; cause: string; points: number; }): boolean {
    if (this.#total + points > cap) return false;
    this.#total += points;
    this.#byCause.set(cause, (this.#byCause.get(cause) ?? 0) + points);
    return true;
  }

  total(): number {
    return this.#total;
  }

  byCause(): Record<string, number> {
    return Object.fromEntries(this.#byCause);
  }
}

/**
 * The line the tick log carries for one tick, so the spend by cause is read from the log and not inferred.
 * @param summary the tick's spend, as `budgetOf` reports it
 * @param summary.total the points spent
 * @param summary.cap the cap they were spent against
 * @param summary.byCause the points spent on each cause
 */
export function budgetLine({ total, cap, byCause }: BudgetSummary): string {
  const causes = Object.entries(byCause).map(([cause, points]) => `${cause} ${points}`).join(", ");
  return `gate-budget: ${total}/${cap} points (${causes})`;
}

export type Budget = ReturnType<typeof budgetOf>;

/** Each tick is its own process, so one budget per process is one budget per tick. */
export const tickBudget: Budget = budgetOf();

/**
 * The points one GraphQL read is charged. An ESTIMATE of one per call, not a measurement: `gh`'s own cost is per query, and the live
 * one-hour measurement is what would say whether one is right.
 */
export const POINTS_PER_GRAPHQL_READ = 1;

const causeOf = (args: string[]) => args.slice(0, 2).join(" ");

const refusalOf = (args: string[], budget: Budget) => `gate-budget: refused \`gh ${causeOf(args)}\` at ${budget.summary().total}/${budget.summary().cap} points`;

/**
 * `run`, metered: a GraphQL read is charged to the budget first, and REFUSED when the charge would pass its cap. A refusal THROWS, as a failed
 * `gh` does, so every reader's own refusal path takes it: nothing new is thrown at a caller. A `null` budget is the flag being off, and
 * `run` comes back as it was.
 * @param run the `gh` runner it wraps
 * @param budget the tick's budget, or null when the flag is off
 */
export function meteredRun(run: (args: string[], repo?: string) => string, budget: Budget | null): (args: string[], repo?: string) => string {
  if (budget === null) return run;
  return (args, repo) => {
    if (graphqlReadOf(args) && !budget.spend(causeOf(args), POINTS_PER_GRAPHQL_READ)) throw new Error(refusalOf(args, budget));
    return run(args, repo);
  };
}

/**
 * A read that spends GraphQL: `gh pr|issue list|view` and `gh api graphql` that is a QUERY. A mutation is not a read and is never refused
 * by the cap, because a refused write is a lost write (`pr merge`, `issue edit`, the graphql arm call). Only GraphQL is budgeted: `gh pr` and `gh issue` spend the GraphQL pool (5,000 points an hour per account), while `gh api` spends REST core, and GitHub's documentation says a 304 is not charged to the primary limit, which is not measured here.
 * @param args the `gh` arguments of the call
 */
export function graphqlReadOf(args: string[]): boolean {
  const [head, verb] = args;
  const isReadOnly = (head === "pr" || head === "issue") && (verb === "list" || verb === "view");
  if (isReadOnly) return true;
  return head === "api" && verb === "graphql" && !args.some((arg) => /^query=\s*mutation\b/.test(arg));
}

/**
 * `send`, metered call by call, as `meteredRun` meters a read one at a time: each GraphQL read in the batch is charged in order, and one that
 * would pass the cap is answered as a failed call (`refused`) and never sent. The charge is made BEFORE the batch goes out, so a batch whose
 * worker is killed is still counted, which is what GitHub may have spent; the caller's one-by-one fallback then charges its reads again.
 * A `null` budget sends the whole batch as it always was.
 * @param calls the batch of calls, each with its `gh` arguments
 * @param budget the tick's budget, or null when the flag is off
 * @param options the functions that send the calls and that answer a refused one
 * @param options.send sends the calls it is given and returns their answers, in order
 * @param options.refused makes the answer of a call that was refused, from its message
 */
export function meteredBatch<T extends { args: string[]; }, A>(calls: T[], budget: Budget | null, options: { send: (sent: T[]) => A[]; refused: (message: string) => A; }): A[] {
  const { send, refused } = options;
  if (budget === null) return send(calls);
  const refusals = calls.map(({ args }) => (graphqlReadOf(args) && !budget.spend(causeOf(args), POINTS_PER_GRAPHQL_READ) ? refusalOf(args, budget) : null));
  const sent = calls.filter((_, at) => refusals[at] === null);
  const answers = sent.length === 0 ? [] : send(sent);
  let next = 0;
  return refusals.map((message) => (message === null ? answers[next++] : refused(message)));
}
