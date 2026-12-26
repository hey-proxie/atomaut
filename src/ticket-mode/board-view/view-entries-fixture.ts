// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure functions, and a fake storage
/**
 * The board-view tests' shared builders: the ticket list, the run and blocker entries, and the pull request reads they hold.
 */
import { type ViewEntry, type PullHead } from "./view-types-and-filters.ts";
import type { ViewTicket } from "./view-types-and-filters.types.ts";
import type { PullDeclared } from "./pull-declared.types.ts";
import type { PullRead } from "./pull-review-state.types.ts";
import type { TicketFixture } from "./view-entries-fixture.types.ts";

/** A pull request head the watch read as ready to merge: approved at it, no required check red or running (A11-179). */
export const GREEN_HEAD: PullHead = { head: "1a2b3c4d5e6f", approved: true, review: "approved", red: [], pending: [] };

export const viewTicket = (key: string, { status, statusOrder, priority, project, title = key }: TicketFixture): ViewTicket =>
  ({ key, title, status, statusOrder, priority, project, parent: null });

export const TICKETS = [
  viewTicket("NBF-1", { status: "Backlog", statusOrder: 0, priority: 3, project: "Visual Explorer - GA", title: "Fit to View does nothing" }),
  viewTicket("NBF-2", { status: "Backlog", statusOrder: 0, priority: 1, project: "Visual Explorer - GA", title: "Racks removed on Save" }),
  viewTicket("NBF-3", { status: "Backlog", statusOrder: 0, priority: 0, project: null, title: "Favicon" }),
  viewTicket("NBCA-4", { status: "In Progress", statusOrder: 2, priority: 2, project: "Billing", title: "Stripe card" }),
  viewTicket("NBCA-5", { status: "Todo", statusOrder: 1, priority: 0, project: "Billing", title: "Plan picker" }),
];

export const planned = (ticket: ViewTicket, ...uploads: string[]): ViewTicket => ({ ...ticket, uploads });

export const run = (fields: Partial<ViewEntry>): ViewEntry => ({ ticket: { key: "NBF-1" }, phase: "finished", ...fields });

export const blocker = (key: string, state: string, status = state) => ({ key, state, status });

export const shipped = (fields: Partial<ViewEntry> = {}): ViewEntry =>
  ({ ticket: { key: "NBF-1" }, phase: "finished", outcome: { kind: "reviewed", prs: [{ url: "https://github.com/x/a/pull/1" }] }, pullHeads: { "https://github.com/x/a/pull/1": GREEN_HEAD }, ...fields });

export const pulled = (url: string, repository = "agent-org") => ({ url, repo: repository });

export const holderOf = (key: string, patch: Partial<ViewEntry>): ViewEntry => ({ ticket: { key }, phase: "running", ...patch } as ViewEntry);

export const waitingOn = (paths: string[], patch: Partial<ViewEntry> = {}): ViewEntry => ({ ticket: { key: "APP-2" }, phase: "queued", paths, ...patch } as ViewEntry);

/** A pull request's review as the pool read it, with its head at `h1` and nothing else set, unless `extra` says otherwise (A11-119). */
export const read = (extra: Partial<PullRead> = {}): PullRead => ({ head: "91bf0677aaaa", settled: true, reviewing: false, verdict: null, earlier: null, refusal: null, unposted: null, ...extra });

export const STEP_PR = "https://github.com/a11ign/agent-org/pull/1811";

/** The merged bodies were read and declared nothing that overrules the outcome (A11-181): a run's `partial` is then acted on, and shown, as the worker wrote it. */
export const READ: PullDeclared = { kind: "none", urls: [STEP_PR] };

export const PLUGIN_PR = "https://github.com/a11ign/plugin/pull/9";
