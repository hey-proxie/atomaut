// @ts-check
/**
 * It does not edit `ROUTED_TO`, `FLEET_LAB_PATTERNS` or `fleetOrLabAcceptance`.
 */
import { fleetOrLabAcceptance } from "../acceptance-commands/command-classes-and-declarations.ts";
import { isPathRow, oneShotFactory } from "./ceo-one-shot.ts";
import type { ClaimerOptions, OneShotRow, OrderLike } from "./ceo-one-shot.types.ts";
import type { OrchestratorOneShot, RowAdmissionSeams, RowReaderWithLabels, WithOrchestratorOneShotOptions, OrchestratorOneShotFactory } from "./orchestrator-one-shot.types.ts";

const orchestrator = oneShotFactory({
  tag: "orchestrator-one-shot",
  flag: "workers.orchestratorOneShot",
  owner: "orchestrator",
  causes: ["ready-orchestrator-row-unclaimed"],
  briefRole: "orchestrator",
});

/** The flag's key in the host declaration, as `workers.orchestratorOneShot`. */
export const ORCHESTRATOR_ONE_SHOT_FLAG = "workers.orchestratorOneShot";

/** The causes of a one-shot run, a SIBLING of `wake.ts`'s `SPAWN_CAUSES` and never a member of it. */
export const ONE_SHOT_SPAWN_CAUSES: readonly string[] = orchestrator.causes;

/** The role brief the spawned seat is sent to read; one of `SPAWN_BRIEF_ROLES`. */
export const ONE_SHOT_BRIEF_ROLE = "orchestrator";

/**
 * Whether the host declaration turns the one-shot lane on: `workers.orchestratorOneShot` is exactly `true`.
 * The lane is off by default and byte-identical when off.
 */
export const orchestratorOneShotEnabled = orchestrator.enabled;

/** Is this an order of a one-shot run, as {@link withOrchestratorOneShot} writes it? Addressed to `engineers` and carrying one of {@link ONE_SHOT_SPAWN_CAUSES}. */
export const isOneShotOrder = orchestrator.isOrder;

/**
 * THE TICK'S ORDERS, with the gate's order for a ready `lane:orchestrator` row turned into a one-shot run's when the flag is ON and the row is one the lane may run (see the
 * header: not `fleet-gated`, and no fleet or lab command in its Acceptance). The same array comes back when it is OFF. With NO reader handed, no row is converted: the call site
 * has not said how to read a row, and an order that cannot be asked about keeps the gate's session.
 * A spawned seat has no inventory and no control host, so it cannot reach the plane and only ends on the stop hook's bound: that is why a `fleet-gated` row, or one whose Acceptance or body names a fleet or lab command, keeps the gate's session.
 * A row whose body is not a path row keeps it too, since a seat for such a row has no file to commit.
 *
 * @param orders the tick's orders, as the gate made them
 * @param seams the one-shot lane's seams: the flag's reading, the row an order is about, the row's labels and body, and the tree's root files
 * @param seams.enabled the flag's reading; a parameter so a test hands it a stated value
 * @param seams.rowOf the row an order is about (`wake.ts`'s `rowRefOfOrder`); a parameter, so this module does not import the file that imports it
 * @param seams.readRow the row's labels and body, one read; THROWS when it cannot (that order then keeps the gate's session)
 * @param seams.rootFiles the tree's root files, as {@link isPathRow} takes them; a parameter so a test names its own, and the default is the project's `origin/main`
 */
export function withOrchestratorOneShot<T extends OrderLike>(orders: readonly T[], { enabled = orchestratorOneShotEnabled, rowOf, readRow, rootFiles }: WithOrchestratorOneShotOptions<T> = {}): readonly T[] {
  return orchestrator.withOneShot(orders, {
    enabled,
    admits: (order) => isRowAdmittedAsOneShot(order, { rowOf, readRow, rootFiles }),
  });
}

function isRowAdmittedAsOneShot<T>(order: T, { rowOf, readRow, rootFiles }: RowAdmissionSeams<T>): boolean {
  if (rowOf === undefined || readRow === undefined) return false;
  const row = rowOf(order);
  if (row === null) return false;
  return isRowAdmitted(row, readRow, rootFiles);
}

function isRowAdmitted(row: OneShotRow, readRow: RowReaderWithLabels, rootFiles?: Set<string>): boolean {
  try {
    const { body, labels = [] } = readRow(row.number, row.key);
    return !labels.includes("fleet-gated") && fleetOrLabAcceptance(body) === null && isPathRow(body, { rootFiles });
  } catch {
    return false;
  }
}



export const createOrchestratorOneShot: OrchestratorOneShotFactory = orchestrator.create;

/**
 * THE CLAIMER A ONE-SHOT RUN'S SPAWN USES: `inner`'s, preceded by {@link OneShot.hold} and {@link OneShot.stand}, and followed by {@link OneShot.forget} when the claim is refused or
 * the spawn is undone after it. See {@link oneShotFactory}'s `claimer`, which this is.
 * The claim of a converted row is recorded under `orchestrator`, and a row under a future `Fleet-hold-until` is held.
 *
 * @param rowOf the row an order is about (`wake.ts`'s `rowRefOfOrder`); a parameter, so this module does not import the file that imports it
 * @param live the labels present now, which {@link OneShot.hold} reads for a run that is live
 */
export const standInClaimer: (inner: Parameters<typeof orchestrator.claimer>[0], oneShot: OrchestratorOneShot | undefined, options: ClaimerOptions) => ReturnType<typeof orchestrator.claimer> = orchestrator.claimer;
