// @ts-check
/**
 * `POST /api/queue/<KEY>/decision` with `findings` (HEY-674): one Decisions entry that holds the person's words and the held findings named, which then leave the queue naming the ticket.
 */
import { repeatedSince } from "../../accepted-writes/scope.ts";
import type { Answer, Body } from "../../board-routes/index.types.ts";
import { TEXT_CHARS } from "../../board-routes/tracker-write-route/request-checks.ts";
import { wordsOf } from "../../decisions/answer-decision.ts";
import { recordDecision, requestRefusal } from "../../decisions/decision-route.ts";
import { loadMarks } from "../held/marks.ts";
import type { DecisionWrite, FindingsBoard, Refused, TakenDecision } from "./into-ticket.types.ts";
import { withParts } from "./parts.ts";
import { isFindingList, markTaken, refuseFindings, takeFindings } from "./take.ts";
import { release, releasingOnThrow } from "./taken-ids.ts";

/**
 * Record the decision of `body`, its findings after it, in the Decisions of `key`. The limit of a decision's length is for `text` alone.
 * @param write what the decision is recorded through, and the board the findings are held on
 * @param key the ticket's key
 * @param body the request's JSON: `text`, `who` when given, and `findings`
 */
export async function decideWithFindings(write: DecisionWrite, key: string, body: Body): Promise<Answer> {
  const refusal = requestRefusal(body);
  if (refusal !== null) return refuseFindings(400, refusal);
  if (repeatedSince() !== null && isMergedInto(write.board, body.findings, key) && await isWritten(write, key, String(body.text))) return [200, { key, added: false, findings: body.findings }];
  const taken = await takeFindings(write.board, body.findings);
  if ("refusal" in taken) return taken.refusal;
  return releasingOnThrow(write.board.stateDir, taken.ids, () => recordTaken({ write, key, body, taken }));
}

/**
 * Whether every one of `findings` is marked merged into `key` already: a repeat whose first try finished.
 * @param board the board's state
 * @param findings the ids or prefixes named
 * @param key the ticket's key
 */
function isMergedInto(board: FindingsBoard, findings: unknown, key: string): boolean {
  if (!isFindingList(findings)) return false;
  const merged = Object.entries(loadMarks(board.stateDir).merged);
  return findings.every((named) => merged.some(([id, into]) => into === key && id.startsWith(named)));
}

/**
 * Whether the ticket holds the words of `text`: marks alone do not say it, as `filing_merge` writes them too.
 * @param write what the ticket is read through
 * @param write.decisions its tracker
 * @param key the ticket's key
 * @param text the person's words
 */
async function isWritten({ decisions }: DecisionWrite, key: string, text: string): Promise<boolean> {
  const ticket = await decisions.source.read(key);
  return wordsOf(ticket?.description ?? "").includes(wordsOf(text));
}

/**
 * The decision with the taken findings recorded, and they are marked. One that is not recorded lets them go.
 * @param decision what records it, the ticket's key, the request's JSON and the findings taken
 */
async function recordTaken(decision: TakenDecision): Promise<Answer> {
  const { write, key, body, taken } = decision;
  const { ids, groups } = taken;
  const text = withParts(String(body.text), groups, "bold");
  if (text.length > TEXT_CHARS) return letGo(write.board, ids, refuseFindings(400, `the decision with the findings is ${text.length} characters, over the limit of ${TEXT_CHARS}: name fewer`));
  const [status, answer] = await recordDecision(write.decisions, key, { text, ...(typeof body.who === "string" && { who: body.who }) });
  if (status !== 200) return letGo(write.board, ids, [status, { error: `${(answer as Refused).error}; the findings stay held` }]);
  const unmarked = markTaken(write.board, ids, key);
  return [200, { ...(answer as object), findings: ids, ...(unmarked !== null && { unmarked }) }];
}

/**
 * `answer`, with `ids` let go.
 * @param board the board's state
 * @param ids the ids taken
 * @param answer what is answered
 */
function letGo(board: FindingsBoard, ids: readonly string[], answer: Answer): Answer {
  release(board.stateDir, ids);
  return answer;
}
