import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { escalationsNow, isInstanceRefused } from "../wake.ts";
import { isInstanceRefused as instanceRefused } from "../wake/haiku-escalation.ts";
import { HAIKU_MODEL_ID } from "../worker-profile.ts";

const armLine = () => JSON.stringify({ kind: "arm", at: 1, session: "worker-1", row: 1, model: HAIKU_MODEL_ID });
const redHead = (head: string) => JSON.stringify({ kind: "continuation", at: 2, claim: "row-1", cause: "pr-checks-failing", causeKey: `pr-checks-failing/1/${head}` });
const isRefused = () => true;

test("#5110 DONE-WHEN 1: with the flag, three failing heads move a Haiku start to a fresh Sonnet session, and two do not; off, two do", () => {
  const two = [armLine(), redHead("a"), redHead("b")].join("\n");
  const three = [two, redHead("c")].join("\n");
  assert.deepEqual(escalationsNow(two, ["worker-1"], { counts: () => null, haikuDefault: { on: true } }), [], "two failing heads are not three");
  const moved = escalationsNow(three, ["worker-1"], { counts: () => null, haikuDefault: { on: true } });
  assert.deepEqual(moved.map((event) => [event.row, event.session]), [[1, "worker-1"]]);
  assert.match(moved[0].reason, /failed CI 3 times \(the cap is 3\)/);
  assert.equal(escalationsNow(two, ["worker-1"], { counts: () => null }).length, 1, "the control: with the flag off the cap stays 2");
});

test("#5110 DONE-WHEN 1: with the flag, a refusal moves a Haiku start at once, once per row, and never a Sonnet one", () => {
  const record = armLine();
  assert.match(escalationsNow(record, ["worker-1"], { counts: () => null, haikuDefault: { on: true, refused: isRefused } })[0].reason, /refused/);
  assert.deepEqual(escalationsNow(record, ["worker-1"], { counts: () => null, haikuDefault: { on: false, refused: isRefused } }), [], "off, a refusal is not evidence");
  assert.deepEqual(escalationsNow(record, ["worker-1"], { counts: () => null, haikuDefault: { on: true, refused: () => false } }), []);
  const done = [record, JSON.stringify({ kind: "escalation", at: 3, row: 1, session: "worker-1", reason: "x" })].join("\n");
  assert.deepEqual(escalationsNow(done, ["worker-1"], { counts: () => null, haikuDefault: { on: true, refused: isRefused } }), [], "once per row");
  const sonnet = JSON.stringify({ kind: "arm", at: 1, session: "worker-2", row: 2, model: "claude-sonnet-5-5" });
  assert.deepEqual(escalationsNow(sonnet, ["worker-2"], { counts: () => null, haikuDefault: { on: true, refused: isRefused } }), []);
});

const turn = (stop: string) => JSON.stringify({ type: "assistant", message: { id: "m1", role: "assistant", stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 } } });

test("#5110 instanceRefused reads the named session's stop_reason: a refusal is true, an ordinary end is false, and another session's refusal is not this one's", () => {
  const directory = temporaryDirectory("refused-");
  const project = join(directory, "p");
  mkdirSync(project);
  const transcript = (who: string, stop: string) => `${JSON.stringify({ type: "user", message: { role: "user", content: `You are \`${who}\`` } })}\n${turn(stop)}\n`;
  const reader = { readText: (file: string) => readFileSync(file, "utf8"), readHead: (file: string) => readFileSync(file, "utf8") };
  writeFileSync(join(project, "a.jsonl"), transcript("worker-77", "refusal"));
  writeFileSync(join(project, "b.jsonl"), transcript("worker-78", "end_turn"));
  assert.equal(isInstanceRefused("worker-77", directory, reader), true);
  assert.equal(isInstanceRefused("worker-78", directory, reader), false, "the control: an ordinary end of turn");
  assert.equal(isInstanceRefused("worker-none", directory, reader), false, "no transcript names it");
  writeFileSync(join(project, "c.jsonl"), `${transcript("worker-79", "refusal")}${turn("end_turn")}\n`);
  assert.equal(isInstanceRefused("worker-79", directory, reader), false, "a refusal earlier, then a normal end: the latest response decides");
  writeFileSync(join(project, "d.jsonl"), `${transcript("worker-80", "end_turn")}${turn("refusal")}\n`);
  assert.equal(isInstanceRefused("worker-80", directory, reader), true, "a normal end earlier, then a refusal: refused now");
});
