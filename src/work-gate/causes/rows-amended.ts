import { CLAIM_LABEL, CLAIM_RECORD_MARKER } from "../../claims/claim-labels.ts";
import { ANSWER_PREFIX } from "../../waiting-condition.ts";
import { subjectMention, subjectRef } from "../../review/review-attribution.ts";
import { MAX_ROW_ORDERS_PER_TICK, digestOf, labelsOf, sessionOf } from "../vocabulary.ts";

/**
 * A ruling lands as a comment under this heading, so a comment counts only when it carries it. A cause that fired on any comment on a claimed row would wake the holder for their own claim record and build report.
 */
export const CONSTRAINT_COMMENT_MARKER = "## CONSTRAINT";

/**
 * A constraint filed or amended with the row lands in its body, where a comment would be the wrong place.
 */
export const CONSTRAINT_BODY_PREFIX = "Constraint:";

/**
 * The orders for each claimed row that carries an amendment, up to the per-tick limit.
 *
 * @param rows every open row (`readOpenRows`)
 * @param claimedComments `readClaimedRowComments`'s answer. `[]` is "not asked or refused", which reads the body and edge markers and not the comment one: a degradation that can go quiet, never one that invents.
 */
export function claimedRowAmendedOrders(rows: any[], claimedComments: { number?: number; comments?: { body?: string; id?: string; }[]; }[] = []): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  return amendedOrdersFrom(rows, commentsByRow(claimedComments));
}

function commentsByRow(claimedComments: { number?: number; comments?: { body?: string; id?: string; }[]; }[]) {
  return new Map((claimedComments ?? []).map((r) => [Number(r?.number), r?.comments ?? []]));
}

function amendedOrdersFrom(rows: Parameters<typeof claimedRowAmendedOrders>[0], byRow: ReturnType<typeof commentsByRow>): ReturnType<typeof amendedOrder>[] {
  const orders: ReturnType<typeof amendedOrder>[] = [];
  for (const row of rows ?? []) {
    const order = amendedOrderFor(row, byRow);
    if (order && addOrderWithinLimit(orders, order)) break;
  }
  return orders;
}

function addOrderWithinLimit(orders: ReturnType<typeof amendedOrder>[], order: ReturnType<typeof amendedOrder>): boolean {
  orders.push(order);
  return orders.length >= MAX_ROW_ORDERS_PER_TICK;
}

function amendedOrderFor(row: Parameters<typeof amendmentsOn>[0], byRow: ReturnType<typeof commentsByRow>): ReturnType<typeof amendedOrder> | null {
  const session = sessionOf(row);
  if (!session || !labelsOf(row).includes(CLAIM_LABEL)) return null;
  const markers = amendmentsOn(row, byRow.get(Number(row.number)) ?? []);
  if (markers.length === 0) return null;
  return amendedOrder({ row, session, markers });
}

/**
 * Pure: the amendments a CLAIMED row is currently carrying, in a form a causeKey can name.
 *
 * Only the comment marker is dated against the claim, and an open `blockedBy` edge on a claimed row must have arrived after it, since the claim refuses one. A body line is not dated at all, because dating it would cost a timeline call per row, so a constraint filed before the claim fires once after it.
 *
 * @param row the row whose body and open `blockedBy` edges are read for amendments
 * @param comments this row's comments, oldest first
 */
export function amendmentsOn(row: any, comments: { body?: string; id?: string; }[]): { kind: string; id: string; says: string; }[] {
  return [...commentMarkers(comments), ...bodyMarkers(row), ...blockedByMarkers(row)];
}

function commentMarkers(comments: { body?: string; id?: string; }[]): ReturnType<typeof amendmentsOn> {
  const newest = constraintsAfterClaim(comments).at(-1);
  if (!newest) return [];
  return [{ kind: "comment", id: String(newest.id ?? "unidentified"),
    says: `a \`${CONSTRAINT_COMMENT_MARKER}\` comment` }];
}

function bodyMarkers(row: Parameters<typeof amendmentsOn>[0]): ReturnType<typeof amendmentsOn> {
  const markers = [];
  for (const line of constraintLines(row?.body ?? "")) {
    markers.push({ kind: "body", id: digestOf(line), says: `the row body's \`${line}\`` });
  }
  return markers;
}

function blockedByMarkers(row: Parameters<typeof amendmentsOn>[0]): ReturnType<typeof amendmentsOn> {
  const open = openBlockers(row);
  if (open.length === 0) return [];
  return [{ kind: "blocked-by", id: `blocked.${open.join(".")}`,
    says: `an open \`blockedBy\` edge on ${open.map((n) => `#${n}`).join(", ")}` }];
}

/**
 * Pure: the row's STILL-OPEN `blockedBy` numbers, sorted, or `[]`.
 *
 * The numbers are sorted because GitHub returns them in its own order, and an unsorted key would mint a different question for the same blockers.
 *
 * @param row the row whose `blockedBy` nodes are read
 */
export function openBlockers(row: any): number[] {
  return (row?.blockedBy?.nodes ?? [])
    .filter((n: any) => String(n?.state ?? "").toUpperCase() === "OPEN")
    .map((n: any) => Number(n.number))
    .sort((a: number, b: number) => a - b);
}

/**
 * Pure: the row body's `Constraint:` lines, whole, in the order they appear.
 *
 * The whole line is the marker, because a replaced constraint must read as a change; keying on the mere presence of a line would hide it.
 *
 * @param body the row body
 */
function constraintLines(body: string): string[] {
  return [...(body ?? "").matchAll(new RegExp(`^${CONSTRAINT_BODY_PREFIX}\\s*(?:.*\\S)`, "gm"))]
    .map((m) => m[0].trim());
}

/**
 * Pure: the `## CONSTRAINT` comments a row gained AFTER its newest claim record, oldest first.
 *
 * The claim record is the clock: comments come oldest first, so a position is enough. A row with no claim record anchors at the start of the thread, so its oldest claims are still seen, and a row claimed again anchors on the newest record, which is the current holder.
 *
 * @param comments oldest first, as `gh issue list --json comments` returns
 */
export function constraintsAfterClaim(comments: { body?: string; id?: string; }[]): { body?: string; id?: string; }[] {
  const list = comments ?? [];
  let claimedAt = -1;
  for (let i = 0; i < list.length; i += 1) {
    if ((list[i]?.body ?? "").includes(CLAIM_RECORD_MARKER)) claimedAt = i;
  }
  return list.slice(claimedAt + 1).filter((c) => hasConstraintHeading(c?.body ?? ""));
}

/**
 * Pure: does this comment body carry the `## CONSTRAINT` heading as a HEADING?
 *
 * It is anchored to a line start, so a comment that quotes the marker inside a sentence is not a constraint; a plain `includes` would fire on that quote.
 *
 * @param body the comment body
 */
function hasConstraintHeading(body: string) {
  return new RegExp(`^${CONSTRAINT_COMMENT_MARKER}\\s*$`, "m").test(body);
}

/**
 * The order itself, split out so `claimedRowAmendedOrders` stays a walk over rows, under the `max-lines-per-function` limit.
 *
 * The key names every marker, so a second constraint is a new question and an unchanged row repeats the old one. It is not the newest marker, since the three kinds share no clock.
 *
 * @param order the inputs of one order
 * @param order.row the claimed row
 * @param order.session the session holding the row
 * @param order.markers the amendments the row carries, from `amendmentsOn`
 */
function amendedOrder({ row, session, markers }: { row: any; session: string; markers: { kind: string; id: string; says: string; }[]; }) {
  const key = markers.map((m) => m.id).join("+");
  return {
    session,
    cause: "claimed-row-amended",
    subject: `row-${subjectRef(row.repoKey, row.number)}`,
    discriminator: key,
    prompt: amendedPrompt({ row, markers }),
    causeKey: `${session}/claimed-row-amended/row-${subjectRef(row.repoKey, row.number)}/${key}`,
  };
}

const AMENDED_READ_FIRST = "GO AND READ IT BEFORE YOU WRITE ANOTHER LINE, and if you have already built, check the diff "
  + "against it rather than your memory of the brief: a ruling can arrive after the build is "
  + "finished, and nothing else tells the session that holds the row.\n";

const AMENDED_EDGE_NOTE = "`Not-before: YYYY-MM-DD` line for a date. Each clears itself.\n"
  + "IF IT IS AN OPEN `blockedBy` EDGE: you were not refused at claim time because the edge did not "
  + "exist then (`blocked-by-edge-rule.ts` would have refused you) -- it arrived while you held the "
  + "row, which is exactly what happened to #1918 on #2100.";

function amendedPrompt({ row, markers }: { row: Parameters<typeof amendmentsOn>[0]; markers: ReturnType<typeof amendmentsOn>; }): string {
  return `${subjectMention(row)} IS YOURS AND IT HAS CHANGED UNDER YOU. It now carries `
    + `${markers.map((m) => m.says).join(" and ")}.\n`
    + AMENDED_READ_FIRST
    + "THEN SAY WHAT YOU DID ABOUT IT, on the row. If the constraint makes the row unbuildable as "
    + `written, that is an answer and it goes in a FIELD: \`${ANSWER_PREFIX}<session>\` for a ruling, `
    + `\`gh issue edit ${row.number} --add-blocked-by <n>\` for a row you must wait on, a `
    + AMENDED_EDGE_NOTE;
}
