// @ts-check
import { firingWaits, KIND_WORDS, UNROUTED_WAIT_SIGNAL, unroutedWaits, WAIT_KINDS } from "./detect.ts";
import type { WaitKind } from "./detect.ts";
import type { FiringWait, WaitCase } from "./detect.types.ts";
import { waitedFor } from "./request.ts";
import { firstLine, kindSettler } from "./settle.ts";
import { loadWaitsState, saveWaitsState } from "./state.ts";
import type { WaitsState } from "./state.types.ts";
import type { KindSettler, WaitSweep, WaitSweepDependencies } from "./sweep.types.ts";
import type { TicketRequest } from "../dependency-updates/request.types.ts";

/**
 * The sweep over the queue's unrouted waits. Call it on the feedback cadence, and give `requests` to the dependency sweep.
 * A request's key is recorded as asked before its writer is queued, so two ticks never ask twice, and what the last tick found due is dropped first, so a tick that cannot read leaves nothing stale to be asked for.
 * A closed ticket's kind is filed again only when a case recurs after it closed, since a case the ticket already named files nothing.
 * A new case is held only while a merged pull request of the closed ticket is not in the running version, since the ticket closes before the board runs its fix, and a case in that gap is the cause the fix ended.
 * A ticket that cannot be read is neither open nor closed, so nothing is filed or commented for its kind until a later tick reads it.
 * @param dependencies what the sweep reads and writes, and the clock and log it uses
 */
export function unroutedWaitSweep(dependencies: WaitSweepDependencies): WaitSweep {
  const sweeper = new WaitSweeper(dependencies);
  return {
    sweep: () => sweeper.sweep(),
    requests: () => sweeper.pending,
  };
}

class WaitSweeper {
  readonly #dependencies: WaitSweepDependencies;
  readonly #said = new Set<string>();
  readonly #settleKind: KindSettler;
  #pending: TicketRequest[] = [];
  #running = false;

  constructor(dependencies: WaitSweepDependencies) {
    this.#dependencies = dependencies;
    this.#settleKind = kindSettler({ dependencies, ask: (request) => void this.#pending.push(request), sayOnce: (line) => this.#logOnce(line) });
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
    this.#dependencies.log(line);
  }

  #loadWaitsOrSay(): WaitsState | undefined {
    try {
      return loadWaitsState(this.#dependencies.statePath);
    } catch (error) {
      this.#logOnce(`${UNROUTED_WAIT_SIGNAL}: ${this.#dependencies.statePath} cannot be read (${firstLine(error)}), so no wait is read or filed: fix or delete it`);
      return undefined;
    }
  }

  #unroutedCasesOrSay(): WaitCase[] | undefined {
    try {
      return unroutedWaits(this.#dependencies.store.get(), this.#dependencies.unanswered());
    } catch (error) {
      this.#logOnce(`${UNROUTED_WAIT_SIGNAL}: the asks of the session cannot be read (${firstLine(error)}), so no wait is read until they can`);
      return undefined;
    }
  }

  #recordFiring(loaded: WaitsState, cases: readonly WaitCase[]): FiringWait[] {
    const now = this.#dependencies.now();
    const seen = Object.fromEntries(cases.map(({ id }) => [id, loaded.seen[id] ?? now]));
    const firing = firingWaits(cases, seen, now);
    for (const each of firing) if (loaded.firing.every(({ id }) => id !== each.id)) this.#dependencies.log(`${UNROUTED_WAIT_SIGNAL}: ${each.what} has waited ${waitedFor(each.since, now)} since ${new Date(each.since).toISOString()}: ${each.why}`);
    saveWaitsState(this.#dependencies.statePath, { ...loaded, seen, firing, kinds: forgetEnded(loaded.kinds, firing) });
    return firing;
  }

  async #settleKindOrSay(kind: WaitKind, kindCases: readonly FiringWait[]): Promise<void> {
    try {
      await this.#settleKind(kind, kindCases);
    } catch (error) {
      this.#logOnce(`${UNROUTED_WAIT_SIGNAL}: ${KIND_WORDS[kind]} could not be settled (${firstLine(error)}), so the next tick tries again`);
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
