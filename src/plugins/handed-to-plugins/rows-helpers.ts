// @ts-check
import { PROJECT_NUMBER, PROJECT_OWNER } from "../../board-snapshot/board-project.ts";
import { CLAIM_LABEL, READY_LABEL } from "../../claims/claim-labels.ts";
import { parseWaits } from "../../holds/wait-condition.ts";
import { notBeforeDate } from "../../holds/waiting-condition.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { ANSWER_PREFIX, BACKLOG_LABEL, LANE_PREFIX, OUT_OF_RELEASE_LABEL } from "../../project/project-vocabulary.ts";
import type { RowsHelpers, RowsProjectHelpers } from "../contracts/code-host-rows/record-shapes.types.ts";
import { rowsReadHelpers } from "./rows-light-helpers.ts";

/**
 * Core's side of row mode that reads the project, as the code host's `rows` read it.
 * A code host plugin imports core's types only (ADR 0001), so this part stays in core with the project's vocabulary, board and wait syntax, which other parts of core decide too.
 * These modules evaluate the project's declaration when they load and a host with no project refuses that, so only the delegates whose operations read the project import this file.
 */
export const rowsProjectHelpers = (): RowsProjectHelpers => ({
  labels: { claim: CLAIM_LABEL, ready: READY_LABEL, backlog: BACKLOG_LABEL, outOfRelease: OUT_OF_RELEASE_LABEL, answerPrefix: ANSWER_PREFIX, lanePrefix: LANE_PREFIX },
  board: { number: PROJECT_NUMBER, owner: PROJECT_OWNER },
  homeTracker: () => homeProjectDeclaration().tracker[0],
  waits: { parse: parseWaits, notBeforeDate },
});

/** Both parts, for a caller (a test) that builds the code host's `rows` directly and not through the registrations. */
export const rowsHelpers = (): RowsHelpers => ({ ...rowsReadHelpers(), ...rowsProjectHelpers() });
