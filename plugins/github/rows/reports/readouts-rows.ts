import type { RowsHelpersOf, RowsRunners } from "../index.types.ts";
import { probeOf } from "../pool-probes/probe-reads.ts";
import { readoutsReads } from "./readouts-reads.ts";
import type { ProgramLimits, ReadoutsRows } from "./readouts-rows.types.ts";
import type { AnsweringRun } from "../../../../src/plugins/contracts/code-host-rows-facts.types.ts";

/**
 * The operations throw when `gh` refuses, and what a caller does with a refusal stays in core.
 * @param runners the runners this code host was built with
 * @param _helpers the code host's helpers, which this section does not read
 */
export function readoutsRowsOf(runners: RowsRunners, _helpers: RowsHelpersOf): ReadoutsRows {
  return {
    ...readoutsReads,
    conditionalProbeOf: ({ path, etag, timeoutMs, maxBuffer }) => probeOf({ path, etag, run: answeringOf(runners, { timeoutMs, maxBuffer }) }),
  };
}

/**
 * The runner that answers how the program ended, as the probe needs it: absent, the probe is refused as every runner of a code host built with none is.
 * @param runners the runners this code host was built with
 * @param request the timeout and output limit the program runs under
 * @param request.timeoutMs how long the program may run, in milliseconds
 * @param request.maxBuffer the most output the program may print
 */
function answeringOf(runners: RowsRunners, request: ProgramLimits): AnsweringRun {

  if (runners.withAnswer === undefined) throw new Error("this code host's rows were built with no runner of their own, so a runner with a policy cannot be made");
  return runners.withAnswer({ ...request, echo: false });
}
