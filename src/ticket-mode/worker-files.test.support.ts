/**
 * Split out of `src/ticket-mode/worker-files.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: BLOCKERS, FINDING, MERGE_STEP, NO_TEAM_STEP, ONLY_TEAM_STEP, OPEN_PULL, PR_REVIEW, READ, READ_LINE, REVIEWED_PR, STEP_1_NONE, UNREAD_PULL, WAITS_ON_CI, WRITER, assertSaysEach, assertTellsOfUnmeetableFindings, briefIn, briefWith, clones, conflictFeedback, conflicted, placedBrief, review, reviewed, rulesBriefs, teamBrief, teamRuleOf, ticket.
 */
// @ts-check

import assert from "node:assert/strict";
import type { WriterForm } from "./queue/queue-entries-and-outcomes.ts";
import type { TicketWriterMode } from "./queue/writer-modes.ts";
import {
  batchPlanBriefText, briefText, conflictLine, planBriefText, reviewBriefText,
  UNMEETABLE_FINDING, writerBriefText,
} from "./worker-files.ts";
import type { Blocker, Ticket } from "./source.ts";
import { ticketReadOf } from "./ticket-read.ts";
import { FAKE_TRACKER_WRITING } from "../plugins/fakes/tracker.ts";

export const ticket = { key: "NBF-1270", title: "Refresh Data gives no feedback", description: "Clicking does nothing visible.", url: "https://linear.app/x/issue/NBF-1270",
  branch: "nbf-1270-refresh", status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 3, parent: "NBF-1200" } as Ticket;

export const clones = { "nbl-ui-netbox": "/work/nbl-ui-netbox", "nbl-ui-platform-libs": "/work/nbl-ui-platform-libs" };

export /** The worker's brief, the single planner's and the batch planner's, built over the same minimal ticket. */
function rulesBriefs() {
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { a: "/a" }, worktreeCommand: "wt", prOpenCommand: "/node /tool/src/bin.ts pr:open" });
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a" }, run: "plan {key} into {dir}" });
  const batch = batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/d", planDir: "/d/plan", clones: { a: "/a" }, run: "plan {keys} into {dir}" });
  return { work, plan, batch };
}

export const reviewed = [{ repo: "nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/806" }];

export const review = (feedback?: string) => reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true,
  ...(feedback === undefined ? {} : { feedback }) });

export // A11-82: a pull request that conflicts with its base is merged first, and a planner says where its work lands and what paths it touches.
const conflicted = `New feedback reached your pull requests after your last round, so the board started this round to answer it.`;

export const conflictFeedback = `${conflictLine("https://github.com/x/nbl-ui-netbox/pull/806", "main")}`;

export // A11-125: a Respond to review round on a run the board handed back at its cap for a conflict merges the base in first, as a feedback round does.
const MERGE_STEP = "1. The text above says a pull request conflicts with its base branch. Merge the base branch into your branch before anything else: `git fetch`, then `git merge origin/<base>` in the worktree of each such pull request. Never rebase, and never force-push. Resolve each conflict keeping both changes' intent, run the repository's own tests, typecheck and lint, and push. Say in your reply on that pull request which files conflicted and how each was resolved.";

export // A11-306: a worker ends its round at the push; the board wakes the run on a red required check and on review feedback.
const WAITS_ON_CI = [/Wait at most/, /--interval/, /gh pr checks <url> --watch/, /If one fails, fix it, push, and wait again/, /Wait for each one's checks/, /sleep \d+; gh (run|pr)/];

export const PR_REVIEW = "a11ign:clean-code-review";

export const briefWith = (over: Partial<Parameters<typeof briefText>[0]> = {}) => briefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270",
  attachments: [], clones, worktreeCommand: "/node /tool/src/bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", drafts: true, ...over });

export const WRITER = { run: "Run the a11ign:create-ticket skill for this request: {request}.", clones: { "nbl-ui-netbox": "/r/netbox" } };

export /** The brief a run of `mode` is given, for the request "x" with nothing else chosen and the team `A11` on the Pick view. */
const briefIn = (mode: TicketWriterMode, pickTeam: string | null = "A11") => writerBriefText({ writing: FAKE_TRACKER_WRITING, ...WRITER, request: "x", mode, placement: "auto", form: {}, dir: "/d", pickTeam });

export /** Each pattern is in the text: a brief is checked as one list of what it must say. */
const assertSaysEach = (text: string, patterns: readonly RegExp[]): void => {
  for (const pattern of patterns) assert.match(text, pattern);
};

export /** The brief of a request placed `placement`, with the choices `form` names, for the request "x". */
const placedBrief = (placement: "auto" | "manual", form: WriterForm) =>
  writerBriefText({ writing: FAKE_TRACKER_WRITING, ...WRITER, request: "x", mode: "quick", placement, form, dir: "/d", pickTeam: "A11" });

export /** The brief of a request filed with the run's `team` on a machine whose Pick view lists `pickTeam`, for the request "x". */
const teamBrief = (team: string | null, pickTeam: string | null) =>
  writerBriefText({ writing: FAKE_TRACKER_WRITING, ...WRITER, request: "x", mode: "quick", placement: "auto", form: {}, dir: "/d", team, pickTeam });

export /** The Team bullet of a brief: the line `- **Team:**` and the four numbered steps under it. */
const teamRuleOf = (brief: string): string => /- \*\*Team:\*\*[^\n]*\n(?: {2}\d\. [^\n]*\n?)+/.exec(brief)![0];

export const STEP_1_NONE = /1\. \*\*The request's own team:\*\* the request sets no team of its own, so the team of the parent ticket the form names, if it names one\. A parent you choose yourself under Auto placement takes its team in the same way\./;

export const ONLY_TEAM_STEP = /3\. \*\*The workspace's only team:\*\* list the teams with the read-only Fake tools, leave out each team that is retired or archived, and use the one team left when exactly one is\./;

export const NO_TEAM_STEP = /4\. \*\*Otherwise\*\* end needs-human, since no team is known\. Never choose among several teams\./;

export // A11-167: every brief carries the ticket text as read at start, with its updatedAt.
const READ = ticketReadOf({ description: ticket.description, updatedAt: "2026-10-21T09:30:00.000Z" }, Date.UTC(2026, 9, 21, 12, 0, 0));

export const READ_LINE = "Read from the tracker at 2026-10-21T12:00:00.000Z; the ticket was last updated 2026-10-21T09:30:00.000Z.";

export const REVIEWED_PR = [{ repo: "nbl-ui-netbox", url: "https://github.com/netboxlabs/nbl-ui-netbox/pull/806" }];

export const FINDING = { key: "A11-165", number: 3, url: "https://github.com/a11ign/announcement-emulator/pull/3", title: "feat: scripted replay", file: "/state/tickets/A11-166/blockers/A11-165-a11ign-announcement-emulator-3.md" };

export const OPEN_PULL = "https://github.com/a11ign/announcement-emulator/pull/4";

export const UNREAD_PULL = "https://github.com/a11ign/announcement-emulator/pull/5";

export /** A blocker with a merged pull request the board read, an open one the tracker titled, and a merged one it has not read yet, and a blocker with none. */
const BLOCKERS: Blocker[] = [
  { key: "A11-165", state: "completed", status: "Done", pulls: { [FINDING.url]: "merged", [OPEN_PULL]: "open", [UNREAD_PULL]: "merged" }, titles: { [OPEN_PULL]: "feat: second step" } },
  { key: "A11-170", state: "started", status: "In Progress", pulls: {} },
];

export function assertTellsOfUnmeetableFindings(brief: string): void {
  assert.ok(brief.includes(UNMEETABLE_FINDING));
  assert.ok(brief.includes('\n{ "kind": "working", '), "the working outcome is one the round may write");
  assert.match(brief, /A `reviewed` that pushes nothing and replies nothing on a pull request the reviewer still blocks is read as the round having stopped, and goes to a person\./);
  assert.equal(brief.includes("a review round) declares nothing"), false, "the escalation rule no longer says a review round cannot wait");
}
