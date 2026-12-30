// @ts-check
/** What the desk does for suites (HEY-552): which run under a lease, and how a lease is booked again as one's. */
import type { Sample } from "../../host-pressure/sample.types.ts";
import { shortReason } from "../booking/floor.ts";
import type { Pending, Reply, SuiteRunning, Waiter } from "../desk.types.ts";
import type { Answer, Ask, Lease, Look } from "../index.types.ts";
import { leaseLeast, lentAbove, suiteLeast } from "../waiting/suite-asks.ts";

/** Who was answered that a suite may start under a lease, and still runs it. */
export class RunningSuites implements SuiteRunning {
  readonly #by = new Map<string, Set<object>>();

  /** `reply`, which notes that `by` runs a suite under the lease `id` when it is told it may. */
  noting(id: string, by: object, reply: Reply): Reply {
    return (answer) => {
      if (answer.ok) this.#by.set(id, (this.#by.get(id) ?? new Set()).add(by));
      reply(answer);
    };
  }

  /** Whether a suite runs under the lease `id`. */
  isRunning(id: string): boolean {
    return (this.#by.get(id)?.size ?? 0) > 0;
  }

  /** `by` runs no suite under the lease `id` any more. */
  ended(id: string, by: object): void {
    this.#by.get(id)?.delete(by);
  }

  /** The lease `id` has ended. */
  forget(id: string): void {
    this.#by.delete(id);
  }
}

/** Whether a suite may start at once under a lease: its `suite` mark says it is one's already, it is not `parked`, and by the `sample` and pressure `state` of a look the host is under no pressure and not short of its floor, as far as it can be read. PURE. */
export function isStartingAtOnce({ suite, parked }: Lease, { sample, state }: Look): boolean {
  if (suite === undefined || parked !== undefined) return false;
  return "unavailable" in sample || (state?.state !== "pressure" && shortReason(sample) === null);
}

/** The lease that a waiter whose ask is a `suite`'s `resumes` and a `resume` has booked already, marked a suite's on the host of `look`: it holds its cores, so there is no turn to wait for. None when there is nothing to mark. PURE. */
export function markedResumed({ ask: { suite }, resumes }: Waiter, look: Look): Lease[] {
  if (suite !== true || resumes === undefined) return [];
  const lease = look.ledger.find((each) => each.id === resumes.id);
  if (lease === undefined || lease.parked !== undefined || lease.suite !== undefined) return [];
  const least = leaseLeast(lease, look.sample);
  return [lentAbove(lease, Math.min(least, lease.jobs))];
}

/** The lease `made` for the suite's `ask`, started on the host of `sample`: what it holds above its least is lent. PURE. */
export function asStarted(made: Lease, ask: Ask, sample: Sample): Lease {
  const least = suiteLeast(ask, sample);
  return lentAbove(made, Math.min(least, made.jobs));
}

/** A request that is answered at once, so there is nothing to withdraw: `reply` is told `answer`. */
export function answered(reply: Reply, answer: Answer): Pending {
  reply(answer);
  return { withdraw: () => {} };
}

/** The answer that gives `lease`, or says it has ended. PURE. */
export const answerOf = (lease: Lease | undefined): Answer => (lease === undefined ? { ok: false, reason: "the lease has ended" } : { ok: true, lease });
