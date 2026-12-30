// @ts-check
/** What `GET /api/budget` answers: the budget, the runs, and each lease with what it uses. */
import type { BudgetView } from "../../board-routes/budget-route.types.ts";
import { usedOf } from "../booking/lease-memory.ts";
import { runCores } from "../booking/run-cores.ts";
import type { SmallLease } from "../index.types.ts";
import type { SmallView, ViewLook } from "../service.types.ts";

/** The view of the `desk`'s leases as `sample` last saw them, beside the live runs, which `liveRuns` (the `runs` of the look) counts. */
export function budgetView({ desk, sample, runs: liveRuns }: ViewLook): BudgetView {
  const small = new Map(desk.small().map((each) => [each.id, each]));
  const leases = desk.leases().map((lease) => {
    const { id, unit, service, name, jobs, memoryBytes, at } = lease;
    return { id, unit, name, jobs, memoryBytes, at, ...(service !== undefined && { service }), ...usedOf(lease, sample), ...tooSmall(small.get(id)) };
  });
  const waiting = desk.waiting();
  const runs = liveRuns();
  return { budget: desk.budget(null), runs, runCores: runCores(desk.leases(), sample, runs), leases, ...(waiting.length > 0 && { waiting }) };
}

/** What the view adds to a lease that is `small`. PURE. */
const tooSmall = (small: SmallLease | undefined): SmallView => (small === undefined ? {} : { heldMinutes: small.heldMinutes, couldHold: small.couldHold });
