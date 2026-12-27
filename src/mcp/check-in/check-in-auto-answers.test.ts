/** `check_in`'s part for the automatic answers since the last check-in (HEY-52). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MINUTE, NOW } from "../board/board-cases.test.support.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import { checkInTools } from "./check-in-tool.ts";

const SINCE = NOW - 20 * MINUTE;
const LONG = `agent-org\n${"and more ".repeat(40)}END`;

const listed = (key: string, more: object = {}) =>
  ({ key, question: "Which repository?\nThe ticket names two.", answer: "agent-org", confidence: 0.97, sources: ["the ticket", "the parent ticket K-9"], at: SINCE, overruleBy: "decision", ...more });

async function checkIn(autoAnswers: unknown, arguments_: Record<string, unknown> = {}): Promise<string> {
  const changes = { changes: [{ key: "K-5", kind: "started", model: "opus", effort: "high", instance: null, at: NOW - MINUTE }], latest: {}, ...(autoAnswers === undefined ? {} : { autoAnswers }) };
  const [tool] = checkInTools({ board: fakeBoard({ [`GET /api/run-changes?since=${SINCE}`]: changes }), now: () => NOW });
  const { text } = await tool!.call(arguments_);
  return text;
}

test("each answer says its ticket, the question's first line, the answer, how sure, the sources and the call that overrules it, straight after the lanes", async () => {
  const answers = [listed("K-1", { overruleBy: "answer" }), listed("K-2"), listed("K-3", { overruledAt: NOW })];
  const text = await checkIn({ since: NOW - 60 * MINUTE, answers });
  const line = "Which repository? => agent-org (97% sure; from the ticket, the parent ticket K-9)";
  assert.ok(text.includes([
    "Answered automatically since 17:00Z (3), overrule what is wrong:",
    `- K-1: ${line}`,
    "  overrule: POST /api/queue/K-1/answer {\"answer\":\"<yours>\"} (docs/answering-a-run.md)",
    `- K-2: ${line}`,
    `  overrule: add_decision(key: "K-2", text: "Overrules the automatic answer of ${new Date(SINCE).toISOString()}: <yours>")`,
    `- K-3: ${line}; overruled by a person`,
    "Since 17:40Z:",
  ].join("\n")), text);
});

test("the concise words cut a long answer, and detail gives it whole", async () => {
  const held = { since: SINCE, answers: [listed("K-1", { answer: LONG })] };
  const concise = await checkIn(held);
  const whole = await checkIn(held, { detail: true });
  assert.ok(!concise.includes("END"), concise);
  assert.ok(concise.includes("agent-org and more"), concise);
  assert.ok(whole.includes(JSON.stringify(LONG).slice(1, -1)), whole);
});

test("there is no part when nothing was answered, nor for a board that does not say", async () => {
  assert.doesNotMatch(await checkIn({ since: SINCE, answers: [] }), /Answered automatically/);
  assert.doesNotMatch(await checkIn(undefined), /Answered automatically/);
});

test("a record that cannot be read says so", async () => {
  assert.match(await checkIn(null), /^Answered automatically: could not be read$/m);
});
