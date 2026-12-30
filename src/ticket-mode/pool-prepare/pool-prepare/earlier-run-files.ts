// @ts-check
/**
 * The files of an earlier run that a new run's folder is cleared of.
 */

import { LIMITS_FILE, LIMITS_STAMP } from "../../claude-limits/status-line.ts";
import { DECISIONS_ROUND_FILE } from "../../decisions/decisions-files.ts";
import { CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE } from "../../plan-claims/path-claims.ts";
import { OUTCOME_SENT_BACK_FILE } from "../../pool-settle/pool-outcome-send-back.ts";
import { SENT_BACK_FILE } from "../../pool-ticket-text/pool-plan-send-back.ts";
import { CAP_DECISION_FILE, CAP_PLANNER_FILE } from "../../round-limits/cap-files.ts";
import { CYCLE_DECISION_FILE, CYCLE_PLANNER_FILE } from "../../round-limits/cycle-files.ts";
import { STANDOFF_DECISION_FILE, STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE } from "../../round-limits/standoff-files.ts";
import { STACK_BASE_FILE } from "../../stacked-pulls/stack-rebase/stack-base-file.ts";
import { FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, OPENED_FILE, OUTCOME_FILE, PR_REVIEW_FILE, PR_REVIEW_LOG_FILE, PUBLISH_FILE, RELEASED_FILE, REVIEW_FILE, STOP_COUNT_FILE, TALK_FILE, WORKING_STOP_FILE } from "../../worker-files/worker-files.ts";

/** The files of an earlier run that a run's folder is cleared of. */
export const EARLIER_RUN_FILES = [OUTCOME_FILE, STOP_COUNT_FILE, WORKING_STOP_FILE, FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE, SENT_BACK_FILE, OUTCOME_SENT_BACK_FILE, REVIEW_FILE, PUBLISH_FILE, OPENED_FILE, TALK_FILE, PR_REVIEW_FILE, PR_REVIEW_LOG_FILE, STACK_BASE_FILE, STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE, STANDOFF_DECISION_FILE, CAP_PLANNER_FILE, CAP_DECISION_FILE, CYCLE_PLANNER_FILE, CYCLE_DECISION_FILE, DECISIONS_ROUND_FILE, RELEASED_FILE, LIMITS_FILE, LIMITS_STAMP];
