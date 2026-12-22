/**
 * Split out of `src/ticket-mode/board-view.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: A183, ATOMAUT_PR, CHANGE, CONTROL_PULL, EPICS, FLEET_PULL, FORBIDDEN, FROM_TEXT, GREEN_HEAD, OPEN_PR, PLAN, PLANNED, PLAN_PATHS, PLUGIN_PR, READ, STEP_3_FILES, STEP_PR, STEP_PULL, TICKETS, TO_TEXT, behind183, blocker, blockerRun, clock, heldWords, holdAndWait, holderOf, keys, planned, publishRun, pulled, queuedStep, read, reviewedRun, run, shipped, stepThree, ticketOf, viewTicket, waitingOn, withOpenPull.
 */
// @ts-check

import { type ViewEntry, type ViewTicket } from "./board-view/view-types-and-filters.ts";
import { runStatus, waitNote, type ViewPublish } from "./board-view/pull-status-and-notes.ts";
import type { PullHead } from "./board-view/view-types-and-filters.ts";
import type { PullDeclared } from "./board-view/pull-declared.ts";
import { reasonOf } from "./board-view/run-reason.ts";
import { type PullRead } from "./board-view/pull-review-state.ts";

export /** A pull request head the watch read as ready to merge: approved at it, no required check red or running (A11-179). */
const GREEN_HEAD: PullHead = { head: "1a2b3c4d5e6f", approved: true, review: "approved", red: [], pending: [] };

export const viewTicket = (key: string, status: string, statusOrder: number, priority: number, project: string | null, title = key): ViewTicket =>
  ({ key, title, status, statusOrder, priority, project });

export const TICKETS = [
  viewTicket("NBF-1", "Backlog", 0, 3, "Visual Explorer - GA", "Fit to View does nothing"),
  viewTicket("NBF-2", "Backlog", 0, 1, "Visual Explorer - GA", "Racks removed on Save"),
  viewTicket("NBF-3", "Backlog", 0, 0, null, "Favicon"),
  viewTicket("NBCA-4", "In Progress", 2, 2, "Billing", "Stripe card"),
  viewTicket("NBCA-5", "Todo", 1, 0, "Billing", "Plan picker"),
];

export const keys = (tickets: readonly ViewTicket[]) => tickets.map((x) => x.key);

export // The NBL host file's pattern: create-ticket names a plan `<KEY>-0001-plan-<slug>.md`.
const PLAN = /-plan-[^/]*\.md$/;

export const planned = (ticket: ViewTicket, ...uploads: string[]): ViewTicket => ({ ...ticket, uploads });

export const PLANNED = [
  planned(viewTicket("NBF-1", "Backlog", 0, 3, "Visual Explorer - GA"), "NBF-1-0001-plan-fit-to-view.md", "NBF-1-adr-0001-zoom.md"),
  planned(viewTicket("NBF-2", "Backlog", 0, 1, "Visual Explorer - GA"), "NBF-2-adr-0001-explanation.md", "screenshot.png"),
  viewTicket("NBF-3", "Backlog", 0, 0, null),
];

export // An epic with a plan, over a ticket with one and a ticket without; and an epic with none over a ticket without.
const EPICS = [
  planned(viewTicket("E-1", "Backlog", 0, 2, null), "E-1-0001-plan-epic.md"),
  { ...planned(viewTicket("E-2", "Backlog", 0, 2, null), "E-2-0001-plan-part.md"), parent: "E-1" },
  { ...viewTicket("E-3", "Backlog", 0, 2, null), parent: "E-1" },
  viewTicket("E-4", "Backlog", 0, 2, null),
  { ...viewTicket("E-5", "Backlog", 0, 2, null), parent: "E-4" },
];

export const run = (fields: Partial<ViewEntry>): ViewEntry => ({ ticket: { key: "NBF-1" }, phase: "finished", ...fields });

export const blocker = (key: string, state: string, status = state) => ({ key, state, status });

export /** A reviewed run (A11-177's) on one open pull request, which the watch read as `head`: the card's status, its reason line and its outcome. */
function reviewedRun(head: Partial<PullHead> | null, fields: Partial<ViewEntry> = {}) {
  const url = "https://github.com/a11ign/a11ign/pull/5717";
  const entry = run({ outcome: { kind: "reviewed", prs: [{ repo: "a11ign", url }] }, pullStates: { [url]: "open" }, ...(head === null ? {} : { pullHeads: { [url]: { ...GREEN_HEAD, head: "58848c34a1b2", ...head } } }), ...fields });
  return { entry, url, status: runStatus(entry), line: reasonOf(entry).line, kind: entry.outcome?.kind };
}

export const shipped = (fields: Partial<ViewEntry> = {}): ViewEntry =>
  ({ ticket: { key: "NBF-1" }, phase: "finished", outcome: { kind: "reviewed", prs: [{ url: "https://github.com/x/a/pull/1" }] }, pullHeads: { "https://github.com/x/a/pull/1": GREEN_HEAD }, ...fields });

export const publishRun = (fields: Partial<ViewPublish> = {}): ViewPublish => ({ keys: ["NBF-1"], phase: "running", ...fields });

export // A11-82: a queued run waits on a path another run holds in its repository.
const pulled = (url: string, repo = "agent-org") => ({ url, repo });

export const holderOf = (key: string, patch: Partial<ViewEntry>): ViewEntry => ({ ticket: { key }, phase: "running", ...patch } as ViewEntry);

export const waitingOn = (paths: string[], patch: Partial<ViewEntry> = {}): ViewEntry => ({ ticket: { key: "APP-2" }, phase: "queued", paths, ...patch } as ViewEntry);

export /** A finished run holding `path` while its pull request `url` is open (its files `pullFiles`), and a queued run waiting on `path`. */
const holdAndWait = (url: string, path: string, pullFiles: string[]) => ({
  hold: holderOf("APP-1", { phase: "finished", paths: [path], outcome: { kind: "draft-pr", prs: [pulled(url)] }, pullFiles: { [url]: pullFiles } }),
  wait: waitingOn([path]),
});

export /** A listed ticket with only the fields the Pick view reads, for the goal and project lists. */
function ticketOf(key: string) {
  return { key, title: key, status: "Backlog", statusOrder: 0, priority: 0, project: null };
}

export /** A pull request's review as the pool read it, with its head at `h1` and nothing else set, unless `extra` says otherwise (A11-119). */
const read = (extra: Partial<PullRead> = {}): PullRead => ({ head: "91bf0677aaaa", settled: true, reviewing: false, verdict: null, earlier: null, refusal: null, unposted: null, ...extra });

export const FORBIDDEN = "gh: Resource not accessible by integration (HTTP 403)";

export const OPEN_PR = { repo: "agent-org", url: "https://github.com/a11ign/agent-org/pull/1802" };

export /** A finished run whose pull request is open: a result kind lists it in its outcome, and any other kind (a round that ended needs-human or crashed) keeps it as the round's `review`. */
const withOpenPull = (fields: Partial<ViewEntry>): ViewEntry => run({ pullStates: { [OPEN_PR.url]: "open" }, review: [OPEN_PR], ...fields });

export const FLEET_PULL = "https://github.com/a11ign/screenreader-fleet/pull/71";

export const CONTROL_PULL = "https://github.com/a11ign/control/pull/130";

export /** A11-183 as the tracker gave it to A11-204 on 2026-10-24: In Progress, one pull request merged, its branch pushed. */
const A183 = { key: "A11-183", state: "started", status: "In Progress", branch: "a11-183-edge-pin", head: "c".repeat(40), pulls: { [FLEET_PULL]: "merged" } };

export /** A11-204, queued behind A11-183 in the fleet repository, with A11-183's merged pull request read as declaring nothing. */
const behind183 = (fields: Partial<ViewEntry> = {}, blocker: object = A183) =>
  run({ ticket: { key: "A11-204" }, phase: "queued", plannedRepo: "screenreader-fleet", blockers: [blocker as never], blockersDeclared: { [FLEET_PULL]: { kind: "none" } }, ...fields });

export const blockerRun = (fields: Partial<ViewEntry>): ViewEntry => run({ ticket: { key: "A11-183" }, ...fields });

export const heldWords = (dependent: ViewEntry, blocker: ViewEntry): string[] => [runStatus(dependent, [dependent, blocker]), waitNote(dependent, [dependent, blocker]) ?? ""];

export const STEP_PR = "https://github.com/a11ign/agent-org/pull/1811";

export /** The merged bodies were read and declared nothing that overrules the outcome (A11-181): a run's `partial` is then acted on, and shown, as the worker wrote it. */
const READ: PullDeclared = { kind: "none", urls: [STEP_PR] };

export const queuedStep = (fields: Partial<ViewEntry> = {}): ViewEntry => ({ ticket: { key: "A11-160" }, phase: "queued", steps: [{ step: 1, of: 9, prs: [STEP_PR] }], ...fields });

export const FROM_TEXT = "# Problem\n\nThe replay drops pages.\n\n## Done-when\n\n* it replays";

export const TO_TEXT = "# Problem\n\nThe replay drops pages.\n\n## Done-when\n\n* it replays\n* it handles the cookie dialog";

export const CHANGE = { at: Date.UTC(2026, 9, 21, 14, 5), from: FROM_TEXT, to: TO_TEXT };

export /** The time of day the board words, in the viewer's zone, as the line says it. */
const clock = (ms: number): string => `${String(new Date(ms).getHours()).padStart(2, "0")}:${String(new Date(ms).getMinutes()).padStart(2, "0")}`;

export const PLUGIN_PR = "https://github.com/a11ign/plugin/pull/9";

export const ATOMAUT_PR = "https://github.com/a11ign/agent-org/pull/1815";

export // A11-175: a run on one step of a multi-step plan holds that step's paths and its open pull requests' files, not the whole plan's. A11-160 (step 3 of 9) held every path its nine steps name, so A11-173 and
// A11-174 sat Blocked on pool-settle.ts and safety-prompt.ts, which its open pull request does not touch.
const STEP_PULL = "https://github.com/a11ign/agent-org/pull/1824";

export const PLAN_PATHS = ["agent-org:src/", "agent-org:plugins/", "agent-org:docs/gh-call-baseline.json"];

export const STEP_3_FILES = ["plugins/github/reviews.ts", "src/ticket-mode/reviewer-port.ts"];

export /** A11-160 as it stood: finished on step 3 with its pull request open, its plan's paths the whole nine steps'. */
const stepThree = (patch: Partial<ViewEntry> = {}) => holderOf("A11-160", { phase: "finished", paths: PLAN_PATHS, partial: "step 3 of 9: reviews, checks and the verdict door", outcome: { kind: "ready-pr", prs: [pulled(STEP_PULL)] },
  pullFiles: { [STEP_PULL]: STEP_3_FILES }, ...patch });
