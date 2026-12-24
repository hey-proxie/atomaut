// @ts-check
import { trackerRenamedTools } from "../plugins/registry.ts";
import { PUBLISHED_FILE } from "../plugins/contracts/publisher.ts";
import { boardFiledBriefText } from "./run-filing/brief.ts";
import { OUTCOME_FILE } from "./ticket-source/outcome.ts";
import { grillBriefText } from "./worker-files/grill-brief.ts";
import { writerRunText, type WriterBriefInputs } from "./worker-files/writer-brief-text.ts";

/** The file a worker writes last, and the one thing the pool and the stop hook read to know a run has ended. It is defined in `outcome.ts`, which reads it. */
export { OUTCOME_FILE };
/** What a publish run writes beside its outcome file: the messages it posted, as `{ "links": ["<message url>", ...] }`. The publisher contract names it (A11-158). */
export { PUBLISHED_FILE };
/** A publish run's brief. It lives in `publish-protocol.ts`, a leaf a publisher plugin's helpers reach without this file (HEY-92). */
export { publishBriefText } from "./brief-text/publish-protocol.ts";
export { PLAN_DIR, STALE_OUTCOME_FILE, STOP_ACTIVE_FILE, STOP_ACTIVE_MS, BRIEF_FILE, STOP_COUNT_FILE, FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, WORKING_STOP_FILE, DENY_FILE, CONNECTORS_FILE, PROTECTED_FILE, REVIEW_FILE, PUBLISH_FILE, WRITER_FILE, TALK_FILE, WAITING_FILE, ASKED_FILE, READY_FILE, OPENED_FILE, PR_REVIEW_FILE, PR_REVIEW_LOG_FILE, QUESTION_FILE, ORDER_FILE } from "./worker-files/run-file-names.ts";
export { PROTECTED_PROGRAMS, defaultBinDir, protectedPaths, workerSettings, workerFlags } from "./worker-files/worker-settings.ts";
export type { HookCommand } from "./worker-files/worker-settings.ts";
export { writerPrompt, talkPrompt, firstPrompt, reviewPrompt } from "./worker-files/run-prompts.ts";
export type { RoundCause } from "./worker-files/run-prompts.ts";
export { writerTools, requestQuoted, formText } from "./worker-files/writer-brief-text.ts";
export { conflictLine, CONFLICT_LINE, conflictsIn } from "./worker-files/review-rounds.ts";
export { reviewBriefText } from "./worker-files/review-brief.ts";
export { UNMEETABLE_FINDING } from "./worker-files/review-brief-rules.ts";
export { PLAN_DEVIATION } from "./worker-files/worker-brief-rules.ts";
export { PLANNING_DENY, planBriefText, batchPlanBriefText } from "./worker-files/plan-brief.ts";
export type { BatchTicket } from "./worker-files/plan-brief.ts";
export { reposText, releasedWaitText } from "./worker-files/brief-sections.ts";
export type { ParentTicket } from "./worker-files/brief-sections.ts";
export { briefText } from "./worker-files/work-brief.ts";

/**
 * A new-ticket run's brief (A11-94, A11-124, A11-135): the instruction the machine configures, with the person's request, the folder and the board's mode
 * filled in, the choices the form made and where each lands, the team, the repositories it may read, and the outcome it writes last. The run runs the
 * create-ticket skill in full, in the mode the board chose, and files its own ticket and plan through the tracker's tools (`writerTools`).
 * Its one prohibition is an update to a ticket it did not create. It names both forms of each granted tool that `renamed` lists. With `boardFiles` the board files what the run writes (HEY-285). PURE.
 * @param given the new-ticket run's inputs, as one object
 * @param given.run the host file's writer command, with the request and the folder filled in
 * @param given.request the person's request, as they wrote it
 * @param given.mode the board's mode for the run
 * @param given.placement whether the person chose the placement manually, or the writer chooses it all
 * @param given.form the choices the person made on the form
 * @param given.clones the host file's clones: each repository's key and its checkout path
 * @param given.dir the run's folder, which holds its outcome file
 * @param given.team the team the board set on this request, or null: the first team the brief's Team rule takes
 * @param given.pickTeam the team `tickets.pick` lists, or null: the configured tracker team, the second the Team rule takes
 * @param given.ticket the ticket a Grill run grills, read as it is now; a Grill run's brief is the grill of that ticket and files nothing
 * @param given.writing what the tracker plugin files a ticket with: its tools, its priority numbers and what to call it
 * @param given.renamed the tracker's tool names, under their old and new names
 * @param given.boardFiles whether the board files what the run writes
 */
export function writerBriefText(given: WriterBriefInputs): string {
  const { run, request, mode, placement, form, clones, dir, team = null, pickTeam, ticket, writing, renamed = trackerRenamedTools(), boardFiles = false } = given;
  if (ticket !== undefined) return grillBriefText({ ticket, dir });
  if (boardFiles) return boardFiledBriefText({ run, request, mode, placement, form, clones, dir, team, pickTeam, writing });
  return writerRunText({ run, request, mode, placement, form, clones, dir, team, pickTeam, writing, renamed });
}
