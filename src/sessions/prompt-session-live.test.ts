/**
 * HEY-69: a live seat takes chat while busy. The one exception to "typing into a live turn interleaves with it" is a seat of `LIVE_SEATS` prompted with
 * `live: true`, so each case beside the positive one is a neighbour of it that must not be typed: the liaison's is queued, another seat's is refused. The real `promptOrQueue` is driven over a recording
 * herdr and a temp queue file.
 *
 * `prompt-session.ts` reads the project's declaration when it is imported: the test runner lays a fixture host before this file loads (HEY-74).
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { promptOrQueue } from "../prompt-session/deliver-or-queue.ts";
import { EXIT } from "../prompt-session/exit-codes.ts";
import { LIVE_SEATS } from "../prompt-session/live-seats.ts";
import { directRecordPath } from "../prompt-session/order-records.ts";
import { resolveSender } from "../prompt-session/sender-identity.ts";
import { STANCE } from "../prompt-session/stance-declaration.ts";
import { PROMPT_REFUSED_PREFIX, promptWithContext } from "../prompt-session/terminal-prompt.ts";
import { queueHandoff, readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import type { LiveOrderOptions } from "./prompt-session-live.types.ts";

const scratch = mkdtempSync(join(tmpdir(), "prompt-session-live-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const runCount = { value: 0 };

/**
 * The distinct herdr sessions an order's calls name.
 *
 * @param result the order's result, as `order` returns it
 */
const distinctSessions = (result: ReturnType<typeof order>) => [...new Set(sessionsOf(result.calls))];

/** `result` typed nothing and left one order queued for the liaison. */
function assertQueued(result: ReturnType<typeof order>): void {
  assert.equal(result.code, EXIT.QUEUED);
  assert.deepEqual(result.prompts, [], "nothing typed");
  assert.deepEqual(result.queued.map((entry) => entry.session), ["liaison"]);
}

/** One order for `label`, whose seat is `status`, sent with `live`, over a herdr that records each call and refuses `agent prompt` with `refusing`. `held` is queued first, and `session` is the herdr session the seat lives in. */
function order(label: string, status: string, { live, refusing, held = [], session }: LiveOrderOptions = {}) {
  runCount.value += 1;
  const path = join(scratch, `run-${runCount.value}`, "queue");
  for (const [index, entry] of held.entries()) queueHandoff(path, { session: label, prompt: `held order ${index}`, ...entry });
  const calls: string[][] = [];
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    if (refusing !== undefined && arguments_[3] === "prompt") throw new Error(refusing);
    return "";
  };
  const code = promptOrQueue({ run, label, text: "use the other branch", agents: [{ label, status }], path, stance: STANCE.ORDER, sender: "chairman via Telegram", sleep: () => {}, contextRoot: scratch, live, session });
  const prompts = calls.filter((arguments_) => arguments_[2] === "agent" && arguments_[3] === "prompt").map((arguments_) => arguments_[5]);
  const direct = existsSync(directRecordPath(path)) ? readFileSync(directRecordPath(path), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  return { code, calls, prompts, queued: existsSync(path) ? readHandoffs(path) : [], direct };
}

test("only the liaison takes chat while busy", () => {
  assert.deepEqual(LIVE_SEATS, ["liaison"]);
  assert.ok(Object.isFrozen(LIVE_SEATS));
});

test("a working liaison with `live` is typed into at once: one `agent prompt` after its allowance is read, no /clear, no /compact, nothing queued", () => {
  const result = order("liaison", "working", { live: true });
  assert.equal(result.code, EXIT.OK);
  assert.deepEqual(result.calls.map((arguments_) => arguments_.slice(0, 5)), [["--session", "org", "agent", "get", "liaison"], ["--session", "org", "agent", "prompt", "liaison"]]);
  assert.match(result.prompts[0], /use the other branch/);
  assert.doesNotMatch(result.prompts[0], /\/clear|\/compact/);
  assert.deepEqual(result.queued, []);
  assert.deepEqual(result.direct.map((line) => [line.session, line.cleared, line.live]), [["liaison", false, true]]);
});

test("a working liaison without `live` is queued; a working seat that is not a live seat is refused, `live` or not, with nothing typed and nothing queued", () => {
  for (const live of [undefined, false]) assertQueued(order("liaison", "working", { live }));
  for (const [label, live] of [["reviewer", true], ["ceo", true], ["ceo", undefined]] as const) {
    const { code, prompts, queued } = order(label, "working", { live });
    assert.deepEqual({ code, prompts, queued }, { code: EXIT.REFUSED, prompts: [], queued: [] }, label);
  }
});

test("a blocked or unknown liaison is queued, `live` or not", () => {
  for (const status of ["blocked", "unknown"]) assertQueued(order("liaison", status, { live: true }));
});

test("a live prompt herdr refuses is queued, and no direct delivery is recorded", () => {
  const result = order("liaison", "working", { live: true, refusing: "agent_blocked" });
  assert.equal(result.code, EXIT.QUEUED);
  assert.deepEqual(result.queued.map((entry) => entry.session), ["liaison"]);
  assert.deepEqual(result.direct, []);
});

test("an idle liaison with `live` takes the ordinary idle path, which records no `live` delivery", () => {
  const result = order("liaison", "idle", { live: true });
  assert.equal(result.code, EXIT.OK);
  assert.deepEqual(result.direct.map((line) => [line.session, line.live]), [["liaison", undefined]]);
});

test("a live order says how many orders queued before it are still to come, so the seat does not take those as newer", () => {
  const behind = order("liaison", "working", { live: true, held: [{}, {}] });
  assert.match(behind.prompts[0], /2 order\(s\) queued for you before this one/);
  assert.equal(behind.queued.length, 2, "they stay queued");
  for (const held of [[], [{ fyi: true }]]) assert.doesNotMatch(order("liaison", "working", { live: true, held }).prompts[0], /queued for you before/);
});

test("an order whose text cannot be built is reported as a refused prompt, not thrown", () => {
  const unbuildable = { toString: () => { throw new Error("no roster"); } } as unknown as string;
  const { report } = promptWithContext(() => "", { label: "liaison", text: unbuildable }, { sleep: () => {}, contextRoot: scratch });
  assert.equal(report, `${PROMPT_REFUSED_PREFIX}no roster`);
});

/** The herdr session each call of `calls` names. */
const sessionsOf = (calls: string[][]): string[] => calls.map((arguments_) => arguments_[arguments_.indexOf("--session") + 1]);

test("HEY-103: on a ticket host a live message is typed into the liaison in the host's session, and every herdr call names it", () => {
  const result = order("liaison", "working", { live: true, session: "board-x" });
  assert.equal(result.code, EXIT.OK);
  assert.deepEqual(result.calls.map((arguments_) => arguments_.slice(0, 5)), [["--session", "board-x", "agent", "get", "liaison"], ["--session", "board-x", "agent", "prompt", "liaison"]]);
  assert.deepEqual(sessionsOf(result.calls), ["board-x", "board-x"]);
  assert.match(result.prompts[0], /use the other branch/);
});

test("HEY-103: on a ticket host an idle liaison is cleared and prompted in the host's session, and no call names `org`", () => {
  const result = order("liaison", "idle", { live: true, session: "board-x" });
  assert.equal(result.code, EXIT.OK);
  assert.ok(result.calls.length >= 4, "allowance read, /clear, its wait, the order");
  assert.deepEqual([...new Set(sessionsOf(result.calls))], ["board-x"]);
  assert.ok(result.calls.some((arguments_) => arguments_[3] === "prompt" && arguments_[5] === "/clear"), "the clear went to the same session");
});

test("HEY-103: a refused live prompt is queued, and the call that was refused was in the host's session", () => {
  const result = order("liaison", "working", { live: true, refusing: "agent_blocked", session: "board-x" });
  assert.equal(result.code, EXIT.QUEUED);
  assert.deepEqual([...new Set(sessionsOf(result.calls))], ["board-x"]);
});

test("HEY-103: on a project host (the host this test run lays), a live message and an idle delivery name `org` only, as before", () => {
  assert.deepEqual(distinctSessions(order("liaison", "working", { live: true })), ["org"]);
  assert.deepEqual(distinctSessions(order("liaison", "idle", { live: true })), ["org"]);
});

test("HEY-103: the sender is looked up in the session it is given, and in `org` when none is", () => {
  const asked: string[][] = [];
  const run = (arguments_: string[]) => { asked.push(arguments_); return JSON.stringify({ result: { workspaces: [{ workspace_id: "w1", label: "ceo" }] } }); };
  assert.equal(resolveSender(run, "w1", "board-x"), "ceo");
  assert.equal(resolveSender(run, "w1"), "ceo");
  assert.deepEqual(sessionsOf(asked), ["board-x", "org"]);
});
