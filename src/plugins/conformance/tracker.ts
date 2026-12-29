// @ts-check
import type { TicketSource } from "../contracts/tracker.types.ts";
import type { TrackerWriting } from "../contracts/tracker-records.types.ts";
import { expect, hasFunctions, runChecks } from "./suite.ts";
import type { ConformanceResult } from "./suite.types.ts";
import type { TrackerProbe } from "./tracker.types.ts";
import { CHANGE_CHECKS } from "./tracker/change-checks.ts";
import { FILING } from "./tracker/filing-checks.ts";
import { READ_CHECKS } from "./tracker/read-checks.ts";
import { ALWAYS } from "./tracker/required-checks.ts";
import { SETUP } from "./tracker/setup-checks.ts";
import { UPKEEP } from "./tracker/upkeep-checks.ts";
import { WRITING } from "./tracker/writer-declaration.ts";

const REQUIRED_OPERATIONS = ["assigned", "read", "download"] as const;

/**
 * Runs every check against `source`, so one run reports EVERY way a tracker is wrong. `writing` is the plugin's manifest data (contract 1.1); the checks of it are skipped without. Every implementation's own test calls this, so "does Linear honour `read`" and "does the next tracker" are one question with one answer.
 * @param source the tracker under test
 * @param probe the state the caller seeded: the tickets and keys the checks use
 * @param writing the plugin's manifest data for filing a new ticket, when it declares any
 * @throws ContractError listing each failed check
 */
export function runTrackerConformance(source: TicketSource, probe: TrackerProbe, writing?: TrackerWriting): Promise<ConformanceResult> {
  return runChecks("tracker", { source, probe, writing }, {
    shape: ({ source: candidate }) => expect(hasFunctions(candidate, REQUIRED_OPERATIONS), `a tracker is an object with ${REQUIRED_OPERATIONS.join(", ")} functions`),
    always: ALWAYS,
    conditional: { ...READ_CHECKS, ...CHANGE_CHECKS, ...WRITING, ...FILING, ...UPKEEP, ...SETUP },
  });
}
