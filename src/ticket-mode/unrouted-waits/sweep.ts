// @ts-check
import type { Entry as DependencyEntry } from "../dependency-updates/filed.types.ts";
import type { TicketRequest } from "../dependency-updates/request.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { WaitingRun } from "../session-asks/session-answers.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { firingWaits, KIND_WORDS, UNROUTED_WAIT_SIGNAL, unroutedWaits, WAIT_KINDS, type FiringWait, type WaitCase, type WaitKind } from "./detect.ts";
import { waitedFor } from "./request.ts";
import { firstLine, kindSettler } from "./settle.ts";
import type { FixMerge, FixRunning } from "./running.ts";
import { loadWaitsState, saveWaitsState, type WaitsState } from "./state.ts";

export type WaitSweepDeps = Readonly<{
  store: Readonly<{ get: () => Queue }>;
  source: Pick<TicketSource, "read" | "comment" | "pullStates">;
  /** Whether the version of the tool the board runs contains the merged pull request at an address (`running.ts`). */
  fixRunning: (url: string, merge: FixMerge) => Promise<FixRunning>;
  /** `unrouted-waits.json`. */
  statePath: string;
  /** `dependency-tickets.json`, where the writer path records what it was asked for. */
  dependencyPath: string;
  /** The asks of the person's session that have no answer. A file that cannot be read THROWS. */
  unanswered: () => readonly WaitingRun[];
  now: () => number;
  log: (line: string) => void;
}>;

/** The sweep and the requests it hands the dependency sweep. */
export type WaitSweep = Readonly<{ sweep: () => Promise<void>; requests: (tickets: Readonly<Record<string, DependencyEntry>>) => readonly TicketRequest[] }>;

/**
 * The sweep over the queue's unrouted waits. Call it on the feedback cadence, and give `requests` to the dependency sweep.
 * A request's key is recorded as asked before its writer is queued, so two ticks never ask twice, and what the last tick found due is dropped first, so a tick that cannot read leaves nothing stale to be asked for.
 * A closed ticket's kind is filed again only when a case recurs after it closed, since a case the ticket already named files nothing.
 * A new case is held only while a merged pull request of the closed ticket is not in the running version, since the ticket closes before the board runs its fix, and a case in that gap is the cause the fix ended.
 * A ticket that cannot be read is neither open nor closed, so nothing is filed or commented for its kind until a later tick reads it.
 * @param deps what the sweep reads and writes, and the clock and log it uses
 */
export function unroutedWaitSweep(deps: WaitSweepDeps): WaitSweep {
  const sweeper = new WaitSweeper(deps);
  return {
    sweep: () => sweeper.sweep(),
    requests: () => sweeper.pending,
  };
}

class WaitSweeper {
  readonly #deps: WaitSweepDeps;
  readonly #said = new Set<string>();
  readonly #settleKind: (kind: WaitKind, cases: readonly FiringWait[]) => Promise<void>;
  #pending: TicketRequest[] = [];
  #running = false;

  constructor(deps: WaitSweepDeps) {
    this.#deps = deps;
    this.#settleKind = kindSettler({ deps, ask: (request) => void this.#pending.push(request), sayOnce: (line) => this.#logOnce(line) });
  }

  get pending(): readonly TicketRequest[] {
    return this.#pending;
  }

  sweep(): Promise<void> {
    return this.#running ? Promise.resolve() : this.#runSweep();
  }

  async #runSweep(): Promise<void> {
    try {
      this.#running = true;
      await this.#sweepOnce();
    } finally {
      this.#running = false;
    }
  }

  async #sweepOnce(): Promise<void> {
    this.#pending = [];
    const loaded = this.#loadWaitsOrSay();
    if (loaded === undefined) return;
    const cases = this.#unroutedCasesOrSay();
    if (cases === undefined) return;
    const firing = this.#recordFiring(loaded, cases);
    for (const [kind, kindCases] of byKind(firing)) await this.#settleKindOrSay(kind, kindCases);
  }

  #logOnce(line: string): void {
    if (this.#said.has(line)) return;
    this.#said.add(line);
    this.#deps.log(line);
  }

  #loadWaitsOrSay(): WaitsState | undefined {
    try {
      return loadWaitsState(this.#deps.statePath);
    } catch (err) {
      this.#logOnce(`${UNROUTED_WAIT_SIGNAL}: ${this.#deps.statePath} cannot be read (${firstLine(err)}), so no wait is read or filed: fix or delete it`);
      return undefined;
    }
  }

  #unroutedCasesOrSay(): WaitCase[] | undefined {
    try {
      return unroutedWaits(this.#deps.store.get(), this.#deps.unanswered());
    } catch (err) {
      this.#logOnce(`${UNROUTED_WAIT_SIGNAL}: the asks of the session cannot be read (${firstLine(err)}), so no wait is read until they can`);
      return undefined;
    }
  }

  #recordFiring(loaded: WaitsState, cases: readonly WaitCase[]): FiringWait[] {
    const now = this.#deps.now();
    const seen = Object.fromEntries(cases.map(({ id }) => [id, loaded.seen[id] ?? now]));
    const firing = firingWaits(cases, seen, now);
    for (const each of firing) if (!loaded.firing.some(({ id }) => id === each.id)) this.#deps.log(`${UNROUTED_WAIT_SIGNAL}: ${each.what} has waited ${waitedFor(each.since, now)} since ${new Date(each.since).toISOString()}: ${each.why}`);
    saveWaitsState(this.#deps.statePath, { ...loaded, seen, firing, kinds: forgetEnded(loaded.kinds, firing) });
    return firing;
  }

  async #settleKindOrSay(kind: WaitKind, kindCases: readonly FiringWait[]): Promise<void> {
    try {
      await this.#settleKind(kind, kindCases);
    } catch (err) {
      this.#logOnce(`${UNROUTED_WAIT_SIGNAL}: ${KIND_WORDS[kind]} could not be settled (${firstLine(err)}), so the next tick tries again`);
    }
  }
}

/**
 * The kinds' records with each case that is no longer firing forgotten, so a case that comes back while its ticket is open is told again, and the lists do not grow without bound. PURE.
 * @param kinds the kinds' records as last saved
 * @param firing the cases firing now
 */
function forgetEnded(kinds: WaitsState["kinds"], firing: readonly FiringWait[]): WaitsState["kinds"] {
  const ids = new Set(firing.map(({ id }) => id));
  return Object.fromEntries(Object.entries(kinds).map(([kind, record]) => [kind, { ...record, reported: record.reported.filter((id) => ids.has(id)) }]));
}

/**
 * The cases of each kind, in the order of {@link WAIT_KINDS}, leaving out a kind with none.
 * @param firing the cases firing now
 */
function byKind(firing: readonly FiringWait[]): [WaitKind, FiringWait[]][] {
  return WAIT_KINDS.flatMap((kind): [WaitKind, FiringWait[]][] => {
    const cases = firing.filter((each) => each.kind === kind);
    return cases.length === 0 ? [] : [[kind, cases]];
  });
}
