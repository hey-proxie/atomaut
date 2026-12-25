// @ts-check
/**
 * `GET /api/budget` (HEY-143): the host's budget, its pressure state and the jobserver's leases, for the person's session.
 *
 * READ ONLY, AND KEYED like every board route, so a run cannot call it: a run asks the jobserver's socket with `atomaut budget`. The figures are what a person's shell would be given now.
 */
import type { Budget } from "../jobserver/index.types.ts";
import type { Lease } from "../jobserver/index.types.ts";
import type { WaitingAsk } from "../jobserver/index.types.ts";

/** A lease as the route names it. One that holds far less than the host could give says how long it has been held and what it could hold (HEY-291). */
export type LeaseRead = Readonly<Pick<Lease, "id" | "unit" | "service" | "name" | "jobs" | "memoryBytes" | "at"> & { heldMinutes?: number; couldHold?: number }>;

/** What `GET /api/budget` answers: the budget with its state and reason, the live runs that hold a token each, the leases, and the asks that wait when there are any (HEY-306). */
export type BudgetView = Readonly<{ budget: Budget; runs: number; leases: readonly LeaseRead[]; waiting?: readonly WaitingAsk[] }>;

/** `GET /api/budget`, with what `view` reads, for the request's `method` and `path`. Undefined for any other request, and on a board that runs no jobserver. */
export function budgetRoute(view: (() => BudgetView) | undefined, method: string, path: string): [number, unknown] | undefined {
  return method === "GET" && path === "/api/budget" && view !== undefined ? [200, view()] : undefined;
}
