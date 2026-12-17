// @ts-check
/**
 * A worker's finding in a repository that moved (HEY-138), as one pass of the board's filing (`sweep.ts`) handles it: filed on the board that owns the repository (`../repo-holds/owning-board.ts`), or held. It is never filed or related
 * on this board, and spends neither this board's daily cap nor its tracker's room.
 *
 * A SEND THAT GOT NO ANSWER IS NOT REPEATED. The owning board may have filed it, and nothing here can search that board for it, so it is recorded as unconfirmed and held for a person. A board that could not be reached, or that
 * refused, was not given the finding, and it is tried again as a tracker refusal is.
 */
import type { BoardSignal } from "../board-signals/store.ts";
import { fileOnOwningBoard, type MovedRepo, ownerWanted, type OwningBoardDeps, owningConnection } from "../repo-holds/owning-board.ts";
import type { Finding } from "./found.ts";
import type { HeldMeta } from "./held.ts";
import { type FilingLedger, unconfirmedAs, withFiled } from "./ledger.ts";

/** A finding of a moved repository: its id in the ledger, the run that found it, and the text it is filed with. */
export type MovedFinding = Readonly<{ id: string; runKey: string; found: Finding; filing: Readonly<{ title: string; description: string; who: string }> }>;

/** What the filing acts on: the owning board, and the pass's log, held signals, refusals, ledger and time. */
export type MovedPass = Readonly<{
  owning: OwningBoardDeps;
  say: (line: string) => void;
  hold: (id: string, held: Pick<BoardSignal, "key" | "since" | "reason" | "act">, meta: HeldMeta) => void;
  notFiled: (id: string, why: string) => void;
  record: (change: (ledger: FilingLedger) => FilingLedger) => void;
  at: number;
}>;

/**
 * File the finding on the board that owns where its repository moved, or hold it while no connection names that board.
 *
 * @param pass what the board's pass lends
 * @param moved the run's repository and where it went
 * @param finding what the worker found, and its run
 */
export async function fileMovedFinding(pass: MovedPass, moved: MovedRepo, finding: MovedFinding): Promise<void> {
  const read = pass.owning.read();
  if (owningConnection(moved.movedTo, read) !== undefined) return sendToOwner(pass, moved, finding);
  const reason = `${finding.runKey}'s worker found "${finding.found.title}" in ${moved.repo}, which moved to ${moved.movedTo}: not filed on this board`;
  pass.hold(finding.id, { key: null, since: null, reason, act: `${ownerWanted(moved.movedTo, read.refusal)} and the board files it there on its next pass` }, movedMeta(finding));
}

/**
 * Send the finding to the owning board, and record what it filed, or that it may have.
 *
 * @param pass what the board's pass lends
 * @param moved the run's repository and where it went
 * @param finding what the worker found, and its run
 */
async function sendToOwner(pass: MovedPass, moved: MovedRepo, finding: MovedFinding): Promise<void> {
  const { id, filing: { title, description, who } } = finding;
  const answer = await fileOnOwningBoard(pass.owning, moved.movedTo, { title, description, who, priority: "none" });
  if ("refused" in answer) return answer.unanswered === true ? leaveUnconfirmed(pass, finding, answer.refused) : pass.notFiled(id, answer.refused);
  pass.record((ledger) => withFiled(ledger, id, { key: answer.filed.key, now: pass.at, counted: false }));
  pass.say(`board filing: filed ${answer.filed.key} on ${answer.filed.board} for ${id}: ${moved.repo} moved to ${moved.movedTo}`);
}

/**
 * Record that the send got no answer, so that it is never sent again, and hold it from this pass on.
 *
 * @param pass what the board's pass lends
 * @param finding what the worker found, and its run
 * @param words what was said of the send
 */
function leaveUnconfirmed(pass: MovedPass, finding: MovedFinding, words: string): void {
  pass.record((ledger) => unconfirmedAs(ledger, finding.id, words));
  pass.say(`board filing: ${finding.id} was not filed: ${words}`);
  holdUnconfirmed(pass, finding, words);
}

/**
 * Hold a finding that may or may not be filed on the owning board.
 *
 * @param pass what the board's pass lends
 * @param finding what the worker found, and its run
 * @param words what was said of the send
 */
export function holdUnconfirmed(pass: MovedPass, finding: MovedFinding, words: string): void {
  const reason = `${finding.runKey}'s worker found "${finding.found.title}": ${words}`;
  pass.hold(finding.id, { key: null, since: null, reason,
    act: "the board does not send it again, since the first send may have filed it: look on that board, file it there by hand if it is not, and remove the finding from found-on-path.json in the run's folder" }, movedMeta(finding));
}

/**
 * What the held filing of a finding of a moved repository is.
 *
 * @param finding what the worker found, and its run
 */
const movedMeta = (finding: MovedFinding): HeldMeta => ({ title: finding.found.title, runKey: finding.runKey, why: "moved", escalation: null });
