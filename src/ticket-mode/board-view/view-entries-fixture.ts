// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure functions, and a fake storage
/**
 * The board-view tests' shared builders: the ticket list, the run and blocker entries, and the pull request reads they hold.
 */
import { type ViewEntry, type ViewTicket, type PullHead } from "./view-types-and-filters.ts";
import type { PullDeclared } from "./pull-declared.ts";
import { type PullRead } from "./pull-review-state.ts";

/** A pull request head the watch read as ready to merge: approved at it, no required check red or running (A11-179). */
export const GREEN_HEAD: PullHead = { head: "1a2b3c4d5e6f", approved: true, review: "approved", red: [], pending: [] };

export const viewTicket = (key: string, status: string, statusOrder: number, priority: number, project: string | null, title = key): ViewTicket =>
  ({ key, title, status, statusOrder, priority, project });

export const TICKETS = [
  viewTicket("NBF-1", "Backlog", 0, 3, "Visual Explorer - GA", "Fit to View does nothing"),
  viewTicket("NBF-2", "Backlog", 0, 1, "Visual Explorer - GA", "Racks removed on Save"),
  viewTicket("NBF-3", "Backlog", 0, 0, null, "Favicon"),
  viewTicket("NBCA-4", "In Progress", 2, 2, "Billing", "Stripe card"),
  viewTicket("NBCA-5", "Todo", 1, 0, "Billing", "Plan picker"),
];

export const planned = (ticket: ViewTicket, ...uploads: string[]): ViewTicket => ({ ...ticket, uploads });

export const run = (fields: Partial<ViewEntry>): ViewEntry => ({ ticket: { key: "NBF-1" }, phase: "finished", ...fields });

export const blocker = (key: string, state: string, status = state) => ({ key, state, status });

export const shipped = (fields: Partial<ViewEntry> = {}): ViewEntry =>
  ({ ticket: { key: "NBF-1" }, phase: "finished", outcome: { kind: "reviewed", prs: [{ url: "https://github.com/x/a/pull/1" }] }, pullHeads: { "https://github.com/x/a/pull/1": GREEN_HEAD }, ...fields });

export const pulled = (url: string, repo = "agent-org") => ({ url, repo });

export const holderOf = (key: string, patch: Partial<ViewEntry>): ViewEntry => ({ ticket: { key }, phase: "running", ...patch } as ViewEntry);

export const waitingOn = (paths: string[], patch: Partial<ViewEntry> = {}): ViewEntry => ({ ticket: { key: "APP-2" }, phase: "queued", paths, ...patch } as ViewEntry);

/** A pull request's review as the pool read it, with its head at `h1` and nothing else set, unless `extra` says otherwise (A11-119). */
export const read = (extra: Partial<PullRead> = {}): PullRead => ({ head: "91bf0677aaaa", settled: true, reviewing: false, verdict: null, earlier: null, refusal: null, unposted: null, ...extra });

export const STEP_PR = "https://github.com/a11ign/agent-org/pull/1811";

/** The merged bodies were read and declared nothing that overrules the outcome (A11-181): a run's `partial` is then acted on, and shown, as the worker wrote it. */
export const READ: PullDeclared = { kind: "none", urls: [STEP_PR] };

export const PLUGIN_PR = "https://github.com/a11ign/plugin/pull/9";
