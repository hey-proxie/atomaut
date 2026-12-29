/** The failure-ledger record of a move whose smoke start failed. */
import type { Dependencies, Plan } from "../agents/agent-tool-update.types.ts";
import type { FailureEvent } from "../failures/failure-ledger.types.ts";
import { smokeEntryOf } from "./host-seams/tool-names.ts";
import type { SmokeResult } from "./smoke-verdict.types.ts";
import { pairs } from "./version-pairs.ts";

/** The incident's kind, the epic's class. Not seeded in `FAILURE_KINDS`, which a test pins at the six first-move kinds; `repeatsIn` reads any key. */
export const TOOL_DRIFT_KIND = "tool-drift-interactive-prompt";

/**
 * THE INCIDENTS: one per failed smoke, naming the tools, both versions and the pane text. A failed install is not a prompt drift and records none.
 * @param dependencies the clock and the failure ledger
 * @param bad the failed smokes, one incident each
 * @param plan the versions the run moved between
 * @returns the sentence the run's line carries about the ledger, or `""` when nothing was recorded or refused.
 */
export function recordIncidents(dependencies: Dependencies, bad: SmokeResult[], plan: Plan): string {
  const { before, target } = plan;
  const day = new Date(dependencies.now()).toISOString().slice(0, 10);
  const events: FailureEvent[] = bad.map((smoke) => {
    return { classKey: TOOL_DRIFT_KIND, ref: `${day} ${smoke.kind} smoke ${smoke.status}: ${pairs(smokeEntryOf(smoke.kind).tools, before, target)} | pane: ${smoke.pane || smoke.detail}`.replaceAll(/[\t\r\n]+/g, " ") };
  });
  const recorded = events.length === 0 ? null : dependencies.record(events);
  return recorded === null ? "" : (recorded.refused === null ? ` ${events.length} ${TOOL_DRIFT_KIND} incident${events.length === 1 ? "" : "s"} recorded.` : ` INCIDENT NOT RECORDED (${recorded.refused}).`);
}
