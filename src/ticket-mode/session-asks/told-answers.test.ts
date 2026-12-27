import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { isUntold, loadAnswers, resultOf, saveAnswers } from "./session-answers.ts";
import type { AnswerRecord } from "./session-answers.types.ts";
import { setToldAt, untoldAnswers } from "./told-answers.ts";

const STARTED = 1_000;
const record = (over: Partial<AnswerRecord> = {}): AnswerRecord => ({ key: "A11-1", ask: "ask", at: 2_000, result: "ok", answeredAt: 2_500, ...(over.toldAt === undefined ? { isUntold: true as const } : {}), ...over });
const later = (answers: readonly AnswerRecord[], at = 3_000) => resultOf({ answers }, ["A11-1"], { ask: "ask", at, since: STARTED });

test("HEY-405: an untold answer answers a later declaration of the same ask, and a told one does not", () => {
  assert.equal(later([record()]), "ok");
  assert.equal(later([record({ toldAt: 2_600 })]), null);
  assert.equal(later([record({ toldAt: 2_600 })], 2_000), "ok", "a told answer still answers its own declaration");
  assert.equal(later([record()], 1_500), null, "and none answers a declaration earlier than its own");
});

test("HEY-405: a record an older board wrote, with no toldAt, answers its own declaration and no other", () => {
  const old = withoutKeys(record(), "isUntold");
  assert.equal(later([old], 2_000), "ok");
  assert.equal(later([old]), null);
  assert.deepEqual(untoldAnswers([old], ["A11-1"], STARTED), []);
});

test("HEY-405: an answer from before the run first started is another run's, neither matched nor handed over", () => {
  const before = record({ at: STARTED - 1 });
  assert.equal(later([before]), null);
  assert.deepEqual(untoldAnswers([before], ["A11-1"], STARTED), []);
});

test("HEY-405: the untold answers of a run are its tickets' own, oldest first", () => {
  const second = record({ ask: "b", answeredAt: 2_900 });
  const first = record({ key: "A11-2", ask: "a" });
  assert.deepEqual(untoldAnswers([second, first, record({ key: "A11-9" }), record({ ask: "told", toldAt: 1 })], ["A11-1", "A11-2"], STARTED), [first, second]);
});

test("HEY-405: a mark is kept on disk, on the records named only, and can be taken back", () => {
  const path = join(temporaryDirectory("told-answers-"), "session-answers.json");
  const other = record({ ask: "other" });
  saveAnswers(path, { answers: [record(), other] });
  setToldAt(path, [record()], 4_000);
  assert.deepEqual(loadAnswers(path).answers, [record({ toldAt: 4_000 }), other]);
  setToldAt(path, [record()], null);
  assert.deepEqual(loadAnswers(path).answers, [record(), other]);
});

test("an answers file of either older form keeps its meaning: `toldAt: null` is untold and a missing one is not, and each is written back as it was", () => {
  const path = join(temporaryDirectory("answers-older-"), "session-answers.json");
  const bare = { key: "A11-1", ask: "ask", at: 2_000, result: "ok", answeredAt: 2_500 };
  const older = { answers: [{ ...bare, toldAt: null }, { ...bare, ask: "old" }, { ...bare, ask: "told", toldAt: 7 }] };
  writeFileSync(path, JSON.stringify(older));
  const { answers } = loadAnswers(path);
  assert.deepEqual(answers.map((answer) => [isUntold(answer, 0), answer.toldAt]), [[true, undefined], [false, undefined], [false, 7]]);
  saveAnswers(path, { answers });
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), older);
});
