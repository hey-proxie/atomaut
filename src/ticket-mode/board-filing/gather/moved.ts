// @ts-check
/**
 * A worker's finding, or the board's own detector item (HEY-217), about another board's repository, one that moved (HEY-138) or one that board's connection lists (HEY-318), as one pass of the board's filing (`sweep.ts`) handles it: filed on the board that owns the repository (`../../repo-holds/owning-board.ts`), or held. It is never filed or related
 * on this board, and spends neither this board's daily cap nor its tracker's room.
 *
 * THE OWNING BOARD SEARCHES ITS OWN TRACKER (HEY-218). The send asks `unlessCovered`, so that board files nothing when one of its open tickets, or one closed in the last 7 days, already names the title, and answers that ticket, which the ledger
 * records as it does a filed one. Only that board can read that tracker, and one request leaves no gap between the search and the filing.
 * A worker's finding also says who found it (`foundBy`, HEY-420), and that board then counts an open ticket whose title is only like it, and keeps the finding's text there as a comment. The findings of one defect in one pass are sent as one filing (`elsewhere.ts`).
 *
 * A SEND THAT GOT NO ANSWER IS NOT REPEATED. The owning board may have filed it, and nothing here can search that board for it, so it is recorded as unconfirmed and held for a person. A board that could not be reached, or that
 * refused, was not given the finding, and it is tried again as a tracker refusal is.
 */
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { fileOnOwningBoard, movedRepositoryOfRepository, ownerWanted, owningConnection } from "../../repo-holds/owning-board.ts";
import type { OwnerAnswer } from "../../repo-holds/owning-board.types.ts";
import { hasMoved } from "../../repo-holds/repository-owner.ts";
import type { Elsewhere } from "../../repo-holds/repository-owner.types.ts";
import type { HeldMeta } from "../held/held.types.ts";
import { unconfirmedAs, withFiled } from "../ledger.ts";
import { placeField } from "../pending.ts";
import type { Bound, BoundGroup, CoveredFiling, MovedFiling, MovedPass, Sent } from "./moved.types.ts";

/**
 * Settle the detector item `item` that is about a moved repository: held when an earlier send of it got no answer, else sent to the owning board or held. Nothing is done for an item whose repository did not move.
 *
 * @param pass what the board's pass lends
 * @param queue the queue holding the repositories and the record of moves
 * @param item the item as a filing
 * @returns whether the item was sent or held, so that nothing is filed for it on this board
 */
export async function didFileMovedItem(pass: MovedPass, queue: Pick<Queue, "repoHolds" | "repoMoves">, item: MovedFiling): Promise<boolean> {
  const repository = item.item?.repository;
  const moved = repository === undefined || repository === null ? undefined : movedRepositoryOfRepository(queue, repository);
  if (item.unconfirmed !== undefined) holdUnconfirmed(pass, item, item.unconfirmed);
  else if (moved !== undefined) await fileMovedFinding(pass, moved, item);
  return item.unconfirmed !== undefined || moved !== undefined;
}

/**
 * File the finding on the board that owns its repository, or hold it while no connection names that board.
 *
 * @param pass what the board's pass lends
 * @param moved the repository and the name its board is found by
 * @param finding what is filed, and the run whose worker found it, if any
 */
export function fileMovedFinding(pass: MovedPass, moved: Elsewhere, finding: MovedFiling): Promise<void> {
  return fileMovedGroup(pass, [{ moved, finding }], finding.filing);
}

/**
 * File the findings of one defect on the board that owns their repository, as one filing whose outcome is each member's, or hold each while no connection names that board.
 *
 * @param pass what the board's pass lends
 * @param members the findings, all bound for one repository
 * @param sent the one filing that is sent for them
 */
export async function fileMovedGroup(pass: MovedPass, members: BoundGroup, sent: Sent): Promise<void> {
  const read = pass.owning.read();
  if (owningConnection(members[0].moved.movedTo, read) !== undefined) return sendToOwner(pass, members, sent);
  for (const member of members) holdNoOwner(pass, member, read.refusal);
}

/**
 * Hold a finding whose repository no connection names.
 *
 * @param pass what the board's pass lends
 * @param member the finding and its repository
 * @param refusal why the connections file was refused, or null
 */
function holdNoOwner(pass: MovedPass, member: Bound, refusal: string | null): void {
  const { moved, finding } = member;
  const reason = finding.item === undefined
    ? `${finding.runKey}'s worker found "${finding.title}" in ${moved.repo}, ${whereaboutsWords(moved)}: not filed on this board`
    : `the board's detector item "${finding.item.kind}: ${finding.item.target}" is about ${finding.item.repository ?? moved.repo}, ${whereaboutsWords(moved)}: not filed on this board`;
  pass.hold(finding.id, { key: null, since: finding.since, reason, act: `${ownerWanted(moved.movedTo, refusal)} and the board files it there on its next pass` }, movedMeta(finding));
}

/**
 * Send one filing to the owning board, and record for each member what it filed, or that it may have.
 *
 * @param pass what the board's pass lends
 * @param members the findings the filing stands for
 * @param sent what is sent
 */
async function sendToOwner(pass: MovedPass, members: BoundGroup, sent: Sent): Promise<void> {
  const { title, description, who, foundBy } = sent;
  const filing = { title, description, who, priority: "none" as const, unlessCovered: true as const, ...(foundBy !== undefined && { foundBy }) };
  const answer = await fileOnOwningBoard(pass.owning, members[0].moved.movedTo, filing);
  for (const member of members) settleAnswered(pass, member, answer);
}

/**
 * Record what the owning board answered for one finding.
 *
 * @param pass what the board's pass lends
 * @param member the finding and its repository
 * @param answer what the send came to
 */
function settleAnswered(pass: MovedPass, member: Bound, answer: OwnerAnswer): void {
  const { moved, finding } = member;
  const { id } = finding;
  if ("refused" in answer) return answer.unanswered === true ? leaveUnconfirmed(pass, finding, answer.refused) : pass.notFiled(id, answer.refused);
  if ("covered" in answer) return recordCovered(pass, { id, moved, covering: answer.covered });
  pass.record((ledger) => withFiled(ledger, id, { key: answer.filed.key, now: pass.at, counted: false }));
  pass.say(`board filing: filed ${answer.filed.key} on ${answer.filed.board} for ${id}: ${ownedWords(moved, answer.filed.board)}`);
}

/**
 * Record the ticket of the owning board that already names the finding, so that nothing more is sent for it and none of this board's cap is spent.
 *
 * @param pass what the board's pass lends
 * @param covered the finding's id in the ledger, the repository, and the covering ticket's key and the board it is on
 */
function recordCovered(pass: MovedPass, covered: CoveredFiling): void {
  const { id, moved, covering } = covered;
  pass.record((ledger) => withFiled(ledger, id, { key: covering.key, now: pass.at, counted: false }));
  pass.say(`board filing: ${id} is covered by ${covering.key} on ${covering.board}, so nothing was filed: ${ownedWords(moved, covering.board)}`);
}

/**
 * Record that the send got no answer, so that it is never sent again, and hold it from this pass on.
 *
 * @param pass what the board's pass lends
 * @param finding what is filed, and the run whose worker found it, if any
 * @param words what was said of the send
 */
function leaveUnconfirmed(pass: MovedPass, finding: MovedFiling, words: string): void {
  pass.record((ledger) => unconfirmedAs(ledger, finding.id, words));
  pass.say(`board filing: ${finding.id} was not filed: ${words}`);
  holdUnconfirmed(pass, finding, words);
}

/**
 * Hold a finding that may or may not be filed on the owning board.
 *
 * @param pass what the board's pass lends
 * @param finding what is filed, and the run whose worker found it, if any
 * @param words what was said of the send
 */
export function holdUnconfirmed(pass: MovedPass, finding: MovedFiling, words: string): void {
  const reason = finding.item === undefined ? `${finding.runKey}'s worker found "${finding.title}": ${words}` : `the board's detector item "${finding.item.kind}: ${finding.item.target}": ${words}`;
  const undo = finding.item === undefined ? "and remove the finding from found-on-path.json in the run's folder" : "then dismiss it here with filing_dismiss";
  const first = "the board does not send it again, since the first send may have filed it: look on that board, file it there by hand if it is not,";
  pass.hold(finding.id, { key: null, since: finding.since, reason, act: `${first} ${undo}` }, movedMeta(finding));
}

/**
 * Why a repository is not this board's, after its name in a sentence. PURE.
 *
 * @param target the repository
 */
const whereaboutsWords = (target: Elsewhere): string => (hasMoved(target) ? `which moved to ${target.movedTo}` : "which belongs to another board");

/**
 * Why a finding went to `board`, for the board's log. PURE.
 *
 * @param target the repository
 * @param board the connection that names the board it went to
 */
const ownedWords = (target: Elsewhere, board: string): string => (hasMoved(target) ? `${target.repo} moved to ${target.movedTo}` : `${target.repo} belongs to ${board}`);

/**
 * What the held filing of a finding of another board's repository is.
 *
 * @param finding what is filed, and the run whose worker found it, if any
 */
export const movedMeta = (finding: Pick<MovedFiling, "title" | "runKey" | "severity" | "filing" | "item">): HeldMeta =>
  ({ title: finding.title, runKey: finding.runKey, why: "moved", escalation: null, ...(finding.severity !== undefined && { severity: finding.severity }), ...(finding.item === undefined && placeField(finding.filing)) });
