// @ts-check
/**
 * The two cases of a ticketless pull request that the board hands to a worker instead of a card (HEY-157), and the ticket it files for each. PURE.
 *
 * 1. CHANGES REQUESTED: the newest review at the pull request's head that takes a side requests changes. This is the review `detect.ts` already lists.
 * 2. CONFLICT: the pull request conflicts with its base (GitHub says `CONFLICTING` or `DIRTY`), and the newest review at its head that takes a side approves.
 *
 * Both are routine work a worker does on the pull request's own branch. Neither case holds when the state and the feedback were read at different heads: a push came between the two reads, and the next sweep reads again.
 */
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host.types.ts";
import { STUCK_MINUTES } from "../../mcp/needs-attention.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { reviewBody, verdictAtHead } from "./detect.ts";

/** How much of the head's commit a ticket names. */
const SHORT_HEAD = 7;

/** The most characters of a review's body a ticket quotes. */
const REVIEW_CHARS = 10_000;

/** The most characters of a ticket's title: the limit of the tracker write route (`TITLE_CHARS` in `../board-routes/tracker-write-route.ts`, which this pure module does not import, since that module and the board filing import each other). */
const TITLE_CHARS = 200;

/** The time the ticket gives its worker. */
export const TIME_BUDGET = "45 minutes.";

/** The two cases of a hand-off. */
export type HandOffKind = "changes-requested" | "conflict";

/** A case that holds at `head`: who took the side (the reviewer who requested changes, or the one who approved), and, for changes requested, when (ms) the review was posted. */
export type HandOffCase = Readonly<{ kind: HandOffKind; head: string; by: string; reviewedAt: number }>;

/** What a hand-off reads of one pull request. */
export type HandOffRead = Readonly<{ url: string; state: ReviewState; feedback: PullFeedback | null }>;

/** The ticket the board files for a hand-off: its fields, and the Decisions entry's text (recorded under the name `the board`). */
export type HandOffTicket = Readonly<{ title: string; description: string; decision: string }>;

/** What the ticket says in a word of its title for each case. */
const TITLE_WORDS: Readonly<Record<HandOffKind, string>> = { "changes-requested": "answer the changes requested on", conflict: "resolve the merge conflict on" };

/**
 * The case that holds for the pull request `read` (its `state` and `feedback`), or null when none does. PURE.
 * @param read the pull request as read
 */
export function handOffCase(read: HandOffRead): HandOffCase | null {
  const { state, feedback } = read;
  const verdict = verdictAtHead(state);
  if (verdict === null) return null;
  const found = { head: state.head, by: verdict.author, reviewedAt: verdict.at };
  if (verdict.state === "CHANGES_REQUESTED") return { kind: "changes-requested", ...found };
  const conflicts = feedback !== null && feedback.head === state.head && feedback.conflicting && feedback.approvedAtHead;
  return conflicts ? { kind: "conflict", ...found } : null;
}

/**
 * Whether the case has held at an unchanged head for longer than the limit the `ticketless-pull` signal uses, from `since` (ms) to `now` (ms). PURE.
 * @param since when the case began
 * @param now the sweep's time
 */
export const isDue = (since: number, now: number): boolean => now - since > STUCK_MINUTES * 60_000;

/** The line a hand-off's ticket carries, which a search for the ticket finds again: one line for the pull request at `url` and its `head`. PURE. */
export const handOffLine = (url: string, head: string): string => `Ticketless hand-off: ${url}@${head}`;

/**
 * The ticket the board files for the pull request `read` at the case `found`: a title that names the pull request, a description that quotes the finding, the steps, the acceptance, a time budget of 45 minutes and the line a search finds it by. PURE.
 * @param read the pull request as read
 * @param found the case that holds
 */
export function handOffTicket(read: HandOffRead, found: HandOffCase): HandOffTicket {
  const facts = factsOf(read, found);
  return { title: titleOf(facts), description: descriptionOf(facts), decision: `filed by the board from a ticketless pull request: ${found.kind}` };
}

/** What a ticket's text is made of: the pull request as read, the case, and the names of its branch and of the branch it merges into. */
type Facts = Readonly<{ read: HandOffRead; found: HandOffCase; branch: string; base: string }>;

/** The facts of the ticket for the pull request `read` at the case `found`. PURE. */
function factsOf(read: HandOffRead, found: HandOffCase): Facts {
  const { view } = read.state;
  return { read, found, branch: viewText(view, "headRefName", "the pull request's branch"), base: viewText(view, "baseRefName", read.feedback?.base ?? "its base") };
}

/** The part of `view`'s field `name` that is text, or `fallback`. PURE. */
function viewText(view: ReviewState["view"], name: string, fallback: string): string {
  const value: unknown = (view as Readonly<Record<string, unknown>>)[name];
  return typeof value === "string" && value !== "" ? value : fallback;
}

/** The title of the ticket of `facts`: its type and scope, what is done and the pull request's label, cut to the tracker's limit. PURE. */
function titleOf(facts: Facts): string {
  const { read, found } = facts;
  const repository = pullLabel(read.url).split(" #")[0]?.split("/")[1] ?? "";
  return `fix(${repository}): ${TITLE_WORDS[found.kind]} ${pullLabel(read.url)}`.slice(0, TITLE_CHARS);
}

/** The description of the ticket of `facts`, in the order a worker reads it, ending with the line a search finds it by. PURE. */
function descriptionOf(facts: Facts): string {
  const { read, found } = facts;
  const title = viewText(read.state.view, "title", "untitled");
  const sections = [
    `${read.url} ("${title}", \`${facts.branch}\` into \`${facts.base}\`) is an open pull request that no ticket holds.`,
    `## Finding\n\n${findingOf(facts)}`, `## What to do\n\n${stepsOf(facts)}`, `## Acceptance\n\n${acceptanceOf(facts)}`, `## Time budget\n\n${TIME_BUDGET}`,
    handOffLine(read.url, found.head),
  ];
  return `${sections.join("\n\n")}\n`;
}

/** The finding the ticket of `facts` quotes, in a block quote. PURE. */
function findingOf(facts: Facts): string {
  const { read, found, base } = facts;
  const short = found.head.slice(0, SHORT_HEAD);
  if (found.kind === "conflict") return quoted(`Approved by ${found.by} at ${short}, and it conflicts with \`${base}\` (GitHub: CONFLICTING or DIRTY).`);
  const body = reviewBody(read.state, found.head, found.reviewedAt)?.slice(0, REVIEW_CHARS) ?? "(the review has no text)";
  return quoted(`Changes requested by ${found.by} at ${short}:\n\n${body}`);
}

/** `text` as a markdown block quote. PURE. */
const quoted = (text: string): string => text.split("\n").map((line) => `> ${line}`.trimEnd()).join("\n");

/** What the worker of the ticket of `facts` does: the pull request's own branch, the base merged in for a conflict, and the outcome that makes the run hold the pull request. PURE. */
function stepsOf(facts: Facts): string {
  const { read, found, branch, base } = facts;
  return [
    `Work on the pull request's own branch \`${branch}\`. Never open a new pull request.`,
    ...(found.kind === "conflict" ? [`Merge \`${base}\` into the branch. Never rebase it and never force-push.`] : []),
    `End with a \`ready-pr\` outcome that names ${read.url}, which makes the run hold the pull request.`,
  ].join("\n");
}

/** What the worker of the ticket of `facts` checks at the end. PURE. */
function acceptanceOf(facts: Facts): string {
  const { found, base } = facts;
  if (found.kind === "conflict") return `The pull request merges cleanly into \`${base}\` and its checks are green.`;
  return `Every change the review at ${found.head.slice(0, SHORT_HEAD)} requests is made or answered on the pull request, and its checks are green.`;
}
