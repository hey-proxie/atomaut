#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: compare the systemd units this repo SHIPS against the ones the agent host actually runs
/**
 * It re-exports `reviewerDoorPath`, which the gate posts through and the host installs, so both read one definition.
 */
import { reviewerDoorPath } from "./reviewer/reviewer-door-path.ts";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { main } from "./host-units/host-check-run.ts";
export type { RowReviewSkillState } from "./host-units/row-review-skill.types.ts";
export { rowReviewSkillInstall, rowReviewSkillPath, rowReviewSkillState, rowReviewSkillDrift } from "./host-units/row-review-skill.ts";
export { USER_TMPFILES_DIR, unclassifiedEntries, installTmpfiles } from "./host-units/unit-writes.ts";
export { workingDirectoryOf, hostVariableAsRun, unitsWithoutHostEnv } from "./host-units/unit-host-variable.ts";
export { hostInstallUnattended, upkeepSteps, hostUnitsUpkeep, hostUnitsInstallWithNode, hostUnitsInstall } from "./host-units/unit-install-passes.ts";
export { hostUnitDrift, hostInstallPending, emptyProjectUnitsFinding } from "./host-units/installed-unit-drift.ts";
export { missingUnitNodes, missingUnitPrograms } from "./host-units/missing-program-findings.ts";
export { permissionModeDrift, modelEffortDrift } from "./host-units/host-settings-drift.ts";
export { sessionModelDrift, persistentSeatDrift } from "./host-units/session-and-seat-drift.ts";
export { driftReport, hostUnitsNotChecked, projectUnitsLine } from "./host-units/host-check-report.ts";

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main(import.meta.url);

export { reviewerDoorPath };
