// @ts-check
/** The types of `GET /api/budget`: the budget as the route answers it, its leases, and the view that reads it. */
import type { Budget, Lease, WaitingAsk } from "../jobserver/index.types.ts";

/** A lease as the route names it, with what its scope and process tree use now when that is seen (HEY-560, HEY-584). One that holds far less than the host could give says how long it has been held and what it could hold (HEY-291). */
export type LeaseRead = Readonly<Pick<Lease, "id" | "unit" | "service" | "name" | "jobs" | "memoryBytes" | "at"> & { usedBytes?: number; heldMinutes?: number; couldHold?: number }>;

/** What `GET /api/budget` answers: the budget with its state and reason, the live runs and the cores they hold together (HEY-446), the leases, and the asks that wait when there are any (HEY-306). */
export type BudgetView = Readonly<{ budget: Budget; runs: number; runCores?: number; leases: readonly LeaseRead[]; waiting?: readonly WaitingAsk[] }>;

/** The view of the budget that `GET /api/budget` reads. */
export type BudgetRead = () => BudgetView;
