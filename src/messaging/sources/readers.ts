/** The readers the messaging sources ask, bound together: each question is a module of `readers/`, and each throws on failure. */
import { join } from "node:path";

import { ifTheProjectHasIt } from "./absent.ts";
import type { ReadersOptions } from "./readers.types.ts";
import { readEpisodeStart } from "./readers/episode-start.ts";
import { readFixRow } from "./readers/fix-rows.ts";
import { readFleetDrift } from "./readers/fleet-drift.ts";
import { readFleetState } from "./readers/fleet-roster.ts";
import { readGateUnit } from "./readers/gate-unit.ts";
import { readLastMerge } from "./readers/last-merge.ts";
import { readCiRuns, readTrunkRuns } from "./readers/workflow-runs.ts";

/** The delivery ledger in the state directory (`defaultLedgerPath`'s own file name, in the directory `watch.ts` passes as `stateDir`). */
const LEDGER_FILE = "ledger.jsonl";

/**
 * The readers, bound to one repository, one state directory and one set of outside reads. Everything that reaches outside the process comes in as a dependency, so a test
 * replaces it, and the files this layer keeps live under `stateDir`. Each reader throws on failure, and the source turns that throw into `cannot-ask`, never into an all-clear.
 * @param options what the readers are bound to
 * @param options.github the GitHub reads
 * @param options.repo the repository the reads are for
 * @param options.stateDir the directory the files this layer keeps live in
 * @param options.fleetStatePath the state file `fleet-watch` writes
 * @param options.unit the work-tick unit's name, or undefined when the project declares none
 * @param options.systemctl the systemctl call that reads the unit
 * @param options.completionPath where `work-tick.ts` records a completed tick
 * @param options.ledgerPath the delivery ledger, which defaults to its file in `stateDir`
 * @param options.fleetDriftPath the mirrored drift record
 */
export function createReaders({ github, repo, stateDir, fleetStatePath, unit, systemctl, completionPath, ledgerPath = join(stateDir, LEDGER_FILE), fleetDriftPath }: ReadersOptions) {
  return {
    readLastMerge: () => readLastMerge({ github, repo }), readTrunkRuns: () => readTrunkRuns({ github, repo }),
    readCiRuns: () => readCiRuns({ github, repo, stateDir }), readGateUnit: () => readGateUnit({ unit, systemctl, recordPath: completionPath }),
    readFleetState: () => ifTheProjectHasIt(fleetStatePath, () => readFleetState({ path: fleetStatePath })),
    readFleetDrift: () => ifTheProjectHasIt(fleetDriftPath, () => readFleetDrift({ path: fleetDriftPath })),
    readFixRow: (key: string) => readFixRow({ github, repo, key }), readEpisodeStart: (key: string) => readEpisodeStart({ ledgerPath, key }),
  };
}
