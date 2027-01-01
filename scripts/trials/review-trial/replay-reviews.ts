/**
 * HEY-678: which later reviews of past tickets the gate by content would not have asked for, read from their transcripts. It calls no model.
 *
 * A later review is left out when nothing between it and the one before could have changed a file the gate compares: no edit tool on such a file in a
 * checkout and no shell command that may have written. One after a shell command is counted as asked, since the transcript cannot say what it wrote.
 */
import { readFileSync } from "node:fs";

import { isExempt } from "../../../src/ticket-mode/hook/pre-pr-review/review-record.ts";
import { projectsRoot, readSession, ticketSessions } from "../../../src/ticket-mode/skill-cost/session-files.ts";
import { REVIEW } from "../../../src/ticket-mode/skill-cost/session-walk.ts";
import type { SessionCost } from "../../../src/ticket-mode/skill-cost/skill-cost.types.ts";
import { canWrite, isEdit, isPush, isTestRun } from "../../../src/ticket-mode/skill-cost/tool-kinds.ts";
import { eventsOf } from "../../../src/ticket-mode/skill-cost/transcript-events.ts";
import type { TranscriptEvent } from "../../../src/ticket-mode/skill-cost/transcript-events.types.ts";
import { unitsOf } from "../../../src/ticket-mode/skill-cost/units.ts";
import type { Replayed, SessionTotals, SetEntry, Since, TicketFigures, Tool } from "./replay-reviews.types.ts";

const CHECKOUT = /\/tickets\/worktrees\/[^/]+\/[^/]+\/(.*)$/;

const isReview = ({ name, input }: Tool): boolean => name === "Skill" && String(input.skill ?? input.name ?? "").split(":").at(-1) === REVIEW;

/** A shell command that may have written, by the tool's `name` and `input`: a test run only with `--fix`, as the measure reads the two. */
const isShellWrite = ({ name, input }: Tool): boolean => canWrite(name, input) && (!isTestRun(name, input) || String(input.command).includes("--fix"));

const unitsIn = (spend: SessionCost["total"]): number => Object.values(spend).reduce((sum, { tokens }) => sum + unitsOf(tokens), 0);

const whole = (units: number): string => Math.round(units).toLocaleString("en-US");

/** `node scripts/trials/review-trial/replay-reviews.ts [set.json]`: the replay of the tickets of a set, as Markdown. `argv` holds the set's path. */
function main(argv: readonly string[]): void {
  const set = JSON.parse(readFileSync(argv[0] ?? "evals/sets/pilot.json", "utf8")) as SetEntry[];
  const tickets = new Map<string, TicketFigures>();
  const found = ticketSessions(projectsRoot(process.env), { sessions: Number.MAX_SAFE_INTEGER, tickets: set.map(({ ticket }) => ticket) });
  const reviews = found.toSorted((a, b) => a.ticket.localeCompare(b.ticket) || a.modified - b.modified).flatMap((session) => replaySession(session, tickets));
  process.stdout.write(`${report(tickets, reviews)}\n`);
}

/** The later reviews of the session `found` with their units, added to `tickets`. */
function replaySession(found: ReturnType<typeof ticketSessions>[number], tickets: Map<string, TicketFigures>): Replayed[] {
  const cost = readSession(found);
  const read = eventsOf(readFileSync(found.file, "utf8"), found.file);
  if ("unreadable" in cost || "unreadable" in read) throw new Error(`${found.file} cannot be read`);
  const spans = cost.spans.filter(({ skill }) => skill === REVIEW);
  const reviews = laterReviews(read.events).map((review) => ({ ...review, ticket: found.ticket, units: unitsIn(spans.find(({ nth }) => nth === review.nth)?.spend ?? {}) }));
  tickets.set(found.ticket, withSession(tickets.get(found.ticket), { units: unitsIn(cost.total), ran: spans.length }, reviews));
  return reviews;
}

function report(tickets: ReadonlyMap<string, TicketFigures>, reviews: readonly Replayed[]): string {
  const totalled = (key: keyof TicketFigures): number => tickets.values().map((each) => each[key]).reduce((sum, value) => sum + value);
  const [before, leftOut, ran, asked] = [totalled("before"), totalled("leftOut"), totalled("reviews"), totalled("asked")];
  return [
    "| ticket | reviews run | still asked | units before | units after |", "| -- | -- | -- | -- | -- |", ...ticketRows(tickets),
    `| all ${tickets.size} | ${ran} | ${asked} | ${whole(before)} | ${whole(before - leftOut)} |`, "",
    "| before the later review | reviews | units |", "| -- | -- | -- |", ...sinceRows(reviews), "",
    "| left out | units | what the worker did next |", "| -- | -- | -- |", ...leftOutRows(reviews),
  ].join("\n");
}

/** The later reviews of one session, with what stood before each and what came after; `events` is its transcript. */
export function laterReviews(events: readonly TranscriptEvent[]): Omit<Replayed, "ticket" | "units">[] {
  const tools = events.filter((event): event is Tool => event.kind === "tool");
  const at = tools.flatMap((tool, index) => (isReview(tool) ? [index] : []));
  return at.slice(1).map((here, before) => {
    const since = sinceOf(tools.slice((at[before] ?? 0) + 1, here));
    return { nth: before + 2, since, next: since === "nothing" ? next(tools, here) : "" };
  });
}

const NO_FIGURES: TicketFigures = { before: 0, leftOut: 0, reviews: 0, asked: 0 };

/** The figures of a ticket, `known` so far, with one more `session` and its later `reviews`. */
function withSession(known: TicketFigures = NO_FIGURES, session: SessionTotals, reviews: readonly Replayed[]): TicketFigures {
  const unasked = reviews.filter(({ since }) => since === "nothing");
  return {
    before: known.before + session.units,
    reviews: known.reviews + session.ran,
    asked: known.asked + session.ran - unasked.length,
    leftOut: known.leftOut + unasked.reduce((sum, { units }) => sum + units, 0),
  };
}

const ticketRows = (tickets: ReadonlyMap<string, TicketFigures>): string[] =>
  [...tickets].map(([ticket, { before, leftOut, reviews: count, asked }]) => `| ${ticket} | ${count} | ${asked} | ${whole(before)} | ${whole(before - leftOut)} |`);

const sinceRows = (reviews: readonly Replayed[]): string[] => (["nothing", "an edit", "a shell command"] as const).map((since) => {
  const those = reviews.filter((review) => review.since === since);
  return `| ${since} | ${those.length} | ${whole(those.reduce((sum, { units }) => sum + units, 0))} |`;
});

const leftOutRows = (reviews: readonly Replayed[]): string[] =>
  reviews.filter(({ since }) => since === "nothing").map(({ ticket, nth, units, next: then }) => `| ${ticket}, review ${nth} | ${whole(units)} | ${then} |`);

/** What the worker did after the review at `from` in `tools`, until the next review: the first code edit, and whether it pushed. */
function next(tools: readonly Tool[], from: number): string {
  const rest = tools.slice(from + 1);
  const end = rest.findIndex((tool) => isReview(tool));
  const until = end === -1 ? rest : rest.slice(0, end);
  const edit = until.find((tool) => isCodeEdit(tool));
  if (edit !== undefined) return `edited ${CHECKOUT.exec(String(edit.input.file_path))?.[1] ?? "a file"}`;
  return until.some((tool) => isPush(tool.name, tool.input)) ? "pushed, with no code edit" : "no code edit and no push";
}

/** What the tools run `between` two reviews did: a code edit counts before a shell command. */
function sinceOf(between: readonly Tool[]): Since {
  if (between.some((tool) => isCodeEdit(tool))) return "an edit";
  return between.some((tool) => isShellWrite(tool)) ? "a shell command" : "nothing";
}

/** An edit of a file the gate compares, by the tool's `name` and `input`. */
function isCodeEdit({ name, input }: Tool): boolean {
  const path = CHECKOUT.exec(String(input.file_path ?? input.notebook_path ?? ""))?.[1] ?? "";
  return isEdit(name, input) && !isExempt(path);
}

if (import.meta.main) main(process.argv.slice(2));
