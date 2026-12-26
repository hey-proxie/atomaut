/** no-token: declaredGhAccount -- the board is a fake in memory, so no `gh` account is read */
import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { emptyQueue } from "../../ticket-mode/queue-store/queue.ts";
import { enqueue, type Queue } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { loadAnswers, sessionAnswerRoute, sessionAnswersPath } from "../../ticket-mode/session-asks/session-answers.ts";
import { sessionAsksRoute } from "../../ticket-mode/session-asks/session-asks.ts";
import type { Ticket } from "../../ticket-mode/ticket-source/source.ts";
import { actionTools } from "../action-tools.ts";
import { healthOf, NOW, queueOf } from "../board/board-cases.test.support.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import { readTools } from "../read-tools.ts";
import type { AnswerCall, AttentionItemsReply } from "./session-ask-round-trip.types.ts";

const KEY = "A11-634";
const ASKS = ["On the host run `atomaut doctor`; a pass prints no FAIL line", "Read the board's Settings page; a pass lists two models", "On the Mac run `atomaut update`; a pass reads 'installed'"];
const TICKET = { key: KEY, title: KEY, description: "", url: `https://linear.app/a11ign/issue/${KEY}`, branch: "b", status: "Backlog", statusOrder: 0, team: "A11", project: null, priority: 0 } as Ticket;

/** HEY-282: the `needs_attention` and `answer_session_ask` tools over a board that serves its own two session-ask routes over a state directory of its own. */
function session() {
  const stateDirectory = temporaryDirectory("session-ask-round-trip-");
  const queue = waitingQueue();
  const board = { stateDir: stateDirectory, now: () => NOW, queue: () => queue };
  const client = fakeBoard({
    "GET /api/session-asks": () => sessionAsksRoute(board, { method: "GET", path: "/api/session-asks", query: new URLSearchParams() })!,
    [`POST /api/session-asks/${KEY}/answer`]: (body) => sessionAnswerRoute(board, { method: "POST", path: `/api/session-asks/${KEY}/answer`, body })!,
    "GET /api/queue": queueOf([]), "GET /api/health": healthOf({}), "GET /api/board-signals": { at: NOW, signals: [] }, "GET /api/filings?state=held": { at: NOW, state: "held", groups: [] },
  });
  const tools = [...readTools({ board: client, now: () => NOW }), ...actionTools({ board: client })];
  const call = async (name: string, arguments_: Record<string, unknown>) => tools.find((tool) => tool.name === name)!.call(arguments_);
  const items = async () => {
    const listed = await call("needs_attention", { detail: true });
    return (JSON.parse(listed.text) as AttentionItemsReply).items;
  };
  const answer = (ask: string, result: string) => call("answer_session_ask", { key: KEY, ask, result });
  const records = () => loadAnswers(sessionAnswersPath(stateDirectory)).answers.map(({ ask, result }) => ({ ask, result }));
  return { items, answer, records };
}

/** A queue of one run that waits on each of {@link ASKS}. */
function waitingQueue(): Queue {
  const queued = enqueue(emptyQueue(3), [TICKET], { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: null });
  const working = { reason: "waits on the session", at: NOW - 1_000, waits: ASKS.map((ask) => ({ kind: "session" as const, ask })) };
  return { ...queued, entries: queued.entries.map((entry) => ({ ...entry, working })) };
}

const EXPECTED = ASKS.map((ask, n) => ({ ask, result: `saw ${n}` }));

/** Calls `answer` with `sent` for the declared ask `ask`, and asserts it is accepted and the reply quotes the ask as declared. */
async function answersAs(answer: AnswerCall, ask: string, sent: string): Promise<void> {
  const answered = await answer(sent, `saw ${ASKS.indexOf(ask)}`);
  assert.equal(answered.isError, undefined, answered.text);
  assert.ok(answered.text.startsWith(`answered ${KEY}'s session ask "${ask.slice(0, 20)}`), answered.text);
}

for (const field of ["ask", "reason"] as const) {
  test(`HEY-282: each of three asks of one run, copied from its item's ${field}, is accepted and recorded as declared`, async () => {
    const { items, answer, records } = session();
    const listed = await items();
    assert.equal(listed.length, 3);
    for (const item of listed) await answersAs(answer, item.ask, item[field]);
    assert.deepEqual(records(), EXPECTED);
  });
}

test("HEY-282: act names the ask while the run has more than one open, and not once one is left", async () => {
  const { items, answer } = session();
  const listed = await items();
  for (const { act } of listed) assert.match(act, /ask: "<this item's ask field, from detail: true>"/);
  await answer(ASKS[0], "ok");
  await answer(ASKS[1], "ok");
  const remaining = await items();
  assert.deepEqual(remaining.map(({ act }) => act), [`answer_session_ask(key: "${KEY}", result: "<what you saw>") once you have run it`]);
});
