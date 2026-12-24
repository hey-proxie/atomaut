/**
 * Reads a worker's declaration against the claim it is made on: whether it is fresh, and whether what it names still holds. Pure: no file, no code host.
 */
import { DEFAULT_ANSWERER } from "../decisions/decided-by.ts";
import type { ClaimContext, Declaration, DeclarationReading, PrFact, PrRef } from "./declaration-shapes.ts";

/**
 * WHEN THE SESSION'S LAST TURN BEGAN, as far as the wake ledger can say: the newest line that delivered something TO it. The row words freshness as
 * "newer than the worker's last turn end", and a turn ends with its declaration, so the declaration is always a little OLDER than the end it
 * belongs to; the boundary that can be read is the START of the turn, because a prompt delivered to the session is what starts one and nothing
 * else does (nobody is at the terminal). A declaration older than the newest delivery belongs to an earlier turn, which ended before that prompt.
 *
 * A line is `<epochMs>\t<causeKey>[\t<recipient>...]`; a delivery to `session` names it in the recipient field or leads the key with `<session>/`
 * (`nudgeKey`'s and every per-session cause's spelling). The RESET / ESCALATED / VOIDED markers are not deliveries. `null` when none was ever recorded.
 * @param raw the ledger's text
 * @param session the session the ledger is read for
 * @returns the newest delivery's epoch milliseconds, or null when none was recorded
 */
export function lastDeliveredTo(raw: string, session: string): number | null {
  let latest: number | null = null;
  for (const line of raw.split("\n")) {
    const at = deliveredAt(line, session);
    if (at !== null) latest = latest === null ? at : Math.max(latest, at);
  }
  return latest;
}

function deliveredAt(line: string, session: string): number | null {
  const fields = line.trim().split("\t");
  const at = Number(fields[0]);
  if (!Number.isFinite(at) || fields.length < 2) return null;
  if (fields[1] === "RESET" || fields[1] === "ESCALATED" || fields[1] === "VOIDED") return null;
  return fields[1].startsWith(`${session}/`) || fields[2] === session ? at : null;
}

const samePr = (declared: PrRef, open: PrFact): boolean => open.number === declared.number && (declared.repoKey === undefined || open.repoKey === declared.repoKey);

/**
 * PURE. IS THIS DECLARATION AN EXCUSE FOR AN IDLE WORKER NOW. Two questions, in this order: is it FRESH (made after the turn began), and does the
 * condition it names STILL HOLD. A fresh declaration is not an excuse for ever; each state is excused only while the thing it names is true:
 *   `waiting-ci <pr>`      that pull request is open and a check on it is still running (the gate wakes the worker on the result, as it does today);
 *   `waiting-review <pr>`  it is open and its review is not a request for changes (an APPROVED one is the merge queue's, and the worker has nothing to do);
 *   `done`                 the row is closed, or a pull request of the claim merged, or (a `Claimed-nothing:` claim, which has none) every Done-when item is read as met;
 *   `blocked <row>`        that row carries the `answer:<session>` label of the session the declaration NAMES (`to`, else {@link DEFAULT_ANSWERER}); a label
 *                          owed by anyone else is a different wait and does not excuse this one, and the excuse ends the moment the label is removed.
 * @param declaration the session's declaration, or none
 * @param ctx what the gate knows about the claim it is read against
 * @returns the reading of the declaration against the claim
 */
export function declarationReading(declaration: Declaration | null | undefined, ctx: ClaimContext): DeclarationReading {
  if (declaration === null || declaration === undefined) return { kind: "none" };
  const turnStartedAt = Math.max(ctx.claimedAt, ctx.turnStartedAt ?? 0);
  if (declaration.at < turnStartedAt) return { kind: "stale", state: declaration.state, at: declaration.at, turnStartedAt };
  const { state } = declaration;
  if (state === "done") return doneReading(declaration, ctx);
  if (state === "blocked") return blockedReading(declaration, ctx);
  return openPrReading(declaration, ctx);
}

function doneReading(declaration: Declaration, ctx: ClaimContext): DeclarationReading {
  const state = declaration.state;
  const excused = (why: string): DeclarationReading => ({ kind: "excused", state, why });
  const lapsed = (why: string): DeclarationReading => ({ kind: "lapsed", state, why });
  if (ctx.rowClosed === true) return excused("the row is closed");
  if (ctx.mergedPr !== null) return excused(`pull request #${ctx.mergedPr.number} is merged`);
  if (ctx.nothing !== true) return lapsed("the row is still open and no pull request of it has merged");
  return nothingDoneReading(declaration, ctx);
}

/**
 * A `Claimed-nothing:` claim has no pull request to merge, so its `done` is a READING: each Done-when item named, and the comment holding it.
 * @param declaration the declaration being read, a `done` with no pull request
 * @param ctx what the gate knows about the claim
 */
function nothingDoneReading(declaration: Declaration, ctx: ClaimContext): DeclarationReading {
  const lapsed = (why: string): DeclarationReading => ({ kind: "lapsed", state: declaration.state, why });
  const met = declaration.met;
  if (met === undefined) return lapsed("the claim names no pull request, and the declaration reads no Done-when item as met (`done <row> --met=<n>:<comment>`)");
  if (declaration.row !== undefined && declaration.row !== ctx.row) return lapsed(`it names #${declaration.row}, and the row you hold is #${ctx.row}`);
  const items = ctx.doneWhen ?? [];
  if (items.length === 0) return lapsed(`#${ctx.row} has no Done-when items for the reading to cover`);
  const unmet = items.map((text, i) => ({ item: i + 1, text })).filter(({ item }) => !met.some((one) => one.item === item));
  if (unmet.length > 0) return lapsed(`the reading does not cover ${unmet.map(({ item, text }) => `Done-when ${item} (${text})`).join(", ")}`);
  return { kind: "excused", state: declaration.state, why: "the reading is recorded and the row is closed" };
}

function blockedReading(declaration: Declaration, ctx: ClaimContext): DeclarationReading {
  const state = declaration.state;
  const excused = (why: string): DeclarationReading => ({ kind: "excused", state, why });
  const lapsed = (why: string): DeclarationReading => ({ kind: "lapsed", state, why });
  if (declaration.row !== ctx.row) return lapsed(`it names #${declaration.row}, and the row you hold is #${ctx.row}`);
  if (declaration.repo !== undefined && ctx.repo !== undefined && declaration.repo !== ctx.repo) return lapsed(`it names #${declaration.row} of ${declaration.repo}, and the row you hold is #${ctx.row} of ${ctx.repo}`);
  const owed = declaration.to ?? DEFAULT_ANSWERER;
  if (!ctx.answersOwed.includes(owed)) return lapsed(`#${ctx.row} no longer carries the answer label of ${owed}, the session it was declared blocked on${ctx.answersOwed.length > 0 ? ` (it carries ${ctx.answersOwed.join(", ")}'s, which is another wait)` : ""}`);
  return excused(`#${ctx.row} is waiting on an answer from ${owed}`);
}

function openPrReading(declaration: Declaration, ctx: ClaimContext): DeclarationReading {
  const state = declaration.state;
  const excused = (why: string): DeclarationReading => ({ kind: "excused", state, why });
  const lapsed = (why: string): DeclarationReading => ({ kind: "lapsed", state, why });
  const open = declaration.pr === undefined ? undefined : ctx.ownPrs.find((pr) => samePr(declaration.pr as PrRef, pr));
  const named = declaration.pr === undefined ? "its pull request" : `#${declaration.pr.number}`;
  if (open === undefined) return lapsed(`${named} is not open any more${ctx.mergedPr !== null ? ` (pull request #${ctx.mergedPr.number} merged)` : ""}`);
  if (state === "waiting-ci") return open.checksPending === true ? excused(`a check on ${named} is still running`) : lapsed(`no check on ${named} is running, so the result is in`);
  return open.reviewDecision === "CHANGES_REQUESTED" ? lapsed(`${named} has changes requested`) : excused(`${named} is open and waits for a review`);
}
