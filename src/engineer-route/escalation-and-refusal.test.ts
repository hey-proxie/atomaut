import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { escalationsNow, isInstanceRefused } from "../wake.ts";
import { HAIKU_MODEL_ID } from "../worker-profile.ts";

const armLine = (session: string, row: number) => JSON.stringify({ kind: "arm", at: 1, session, row, model: HAIKU_MODEL_ID });
const redHead = (row: number, head: string) => JSON.stringify({ kind: "continuation", at: 2, claim: `row-${row}`, cause: "pr-checks-failing", causeKey: `pr-checks-failing/${row}/${head}` });

test("#5110 DONE-WHEN 1: with the flag, three failing heads move a Haiku start to a fresh Sonnet session, and two do not; off, two do", () => {
  const two = [armLine("worker-1", 1), redHead(1, "a"), redHead(1, "b")].join("\n");
  const three = [two, redHead(1, "c")].join("\n");
  assert.deepEqual(escalationsNow(two, ["worker-1"], { counts: () => null, haikuDefault: { on: true } }), [], "two failing heads are not three");
  const moved = escalationsNow(three, ["worker-1"], { counts: () => null, haikuDefault: { on: true } });
  assert.deepEqual(moved.map((e) => [e.row, e.session]), [[1, "worker-1"]]);
  assert.match(moved[0].reason, /failed CI 3 times \(the cap is 3\)/);
  assert.equal(escalationsNow(two, ["worker-1"], { counts: () => null }).length, 1, "the control: with the flag off the cap stays 2");
});

test("#5110 DONE-WHEN 1: with the flag, a refusal moves a Haiku start at once, once per row, and never a Sonnet one", () => {
  const record = armLine("worker-1", 1);
  const refused = () => true;
  assert.match(escalationsNow(record, ["worker-1"], { counts: () => null, haikuDefault: { on: true, refused } })[0].reason, /refused/);
  assert.deepEqual(escalationsNow(record, ["worker-1"], { counts: () => null, haikuDefault: { on: false, refused } }), [], "off, a refusal is not evidence");
  assert.deepEqual(escalationsNow(record, ["worker-1"], { counts: () => null, haikuDefault: { on: true, refused: () => false } }), []);
  const done = [record, JSON.stringify({ kind: "escalation", at: 3, row: 1, session: "worker-1", reason: "x" })].join("\n");
  assert.deepEqual(escalationsNow(done, ["worker-1"], { counts: () => null, haikuDefault: { on: true, refused } }), [], "once per row");
  const sonnet = JSON.stringify({ kind: "arm", at: 1, session: "worker-2", row: 2, model: "claude-sonnet-5-5" });
  assert.deepEqual(escalationsNow(sonnet, ["worker-2"], { counts: () => null, haikuDefault: { on: true, refused } }), []);
});

test("#5110 instanceRefused reads the named session's stop_reason: a refusal is true, an ordinary end is false, and another session's refusal is not this one's", () => {
  const dir = tmpDir("refused-");
  const project = join(dir, "p");
  mkdirSync(project);
  const turn = (stop: string) => JSON.stringify({ type: "assistant", message: { id: "m1", role: "assistant", stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 } } });
  const transcript = (who: string, stop: string) => `${JSON.stringify({ type: "user", message: { role: "user", content: `You are \`${who}\`` } })}\n${turn(stop)}\n`;
  const reader = { readText: (file: string) => readFileSync(file, "utf8"), readHead: (file: string) => readFileSync(file, "utf8") };
  writeFileSync(join(project, "a.jsonl"), transcript("worker-77", "refusal"));
  writeFileSync(join(project, "b.jsonl"), transcript("worker-78", "end_turn"));
  assert.equal(isInstanceRefused("worker-77", dir, reader), true);
  assert.equal(isInstanceRefused("worker-78", dir, reader), false, "the control: an ordinary end of turn");
  assert.equal(isInstanceRefused("worker-none", dir, reader), false, "no transcript names it");
  writeFileSync(join(project, "c.jsonl"), `${transcript("worker-79", "refusal")}${turn("end_turn")}\n`);
  assert.equal(isInstanceRefused("worker-79", dir, reader), false, "a refusal earlier, then a normal end: the latest response decides");
  writeFileSync(join(project, "d.jsonl"), `${transcript("worker-80", "end_turn")}${turn("refusal")}\n`);
  assert.equal(isInstanceRefused("worker-80", dir, reader), true, "a normal end earlier, then a refusal: refused now");
});
