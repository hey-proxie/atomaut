import { test } from "node:test";
import assert from "node:assert/strict";
import { answeredQuestions, answerToReview, bodyAt, decisionSections, firstAsks, withoutDecisionsFrom } from "./past-cases.ts";

const description = [
  "Do the thing.",
  "## Decisions (Ann, 2026-12-01)",
  "",
  "* **Decision:** keep the queue in order",
  "## Decisions (Ann, 2026-12-10)",
  "",
  "* **Question:** Which repository?",
  "  Both are named.",
  "* **Answer:** atomaut",
  "## Decisions (automatic answer, 2026-12-11)",
  "",
  "* **Question:** Which branch?",
  "* **Answer:** main",
  "## Decisions (Ann, 2026-12-12)",
  "",
  "* **Decision:** Accept the departure of #48, Reading 2.",
  "## Pointers",
  "",
  "kept",
].join("\n");

const url = "https://github.com/o/r/pull/48";
const at = Date.parse("2026-12-10T09:00:00Z");
const verdict = (decision: string) => `needs a decision\n> "${decision}"\nReading 1 (hold the plan): a\nReading 2 (accept the departure): b\nI recommend Reading 2.`;
const askAt = (decision: string, when: number) => ({ ticket: "HEY-1", url, at: when, verdict: verdict(decision) });
const entry = (words: string) => `## Decisions (Ann, 2026-12-10)\n\n* **Decision:** ${words}`;
const planless = (): null => null;


test("HEY-52: a ticket read as of a day holds no Decisions of that day or later", () => {
  const before = withoutDecisionsFrom(description, "2026-12-10");
  assert.equal(before, "Do the thing.\n## Decisions (Ann, 2026-12-01)\n\n* **Decision:** keep the queue in order\n## Pointers\n\nkept");
  const unstamped = "## Decisions\n\n* **Decision:** x";
  assert.equal(withoutDecisionsFrom(unstamped, "2026-12-10"), unstamped, "one with no day is kept");
  assert.deepEqual(decisionSections("```\n## Decisions (Ann, 2026-12-01)\n```"), [], "a fenced heading is no section");
});

test("HEY-52: a run's past question is a person's Question and Answer, never the board's", () => {
  assert.deepEqual(answeredQuestions(description), [{ question: "Which repository?\nBoth are named.", answer: "atomaut", day: "2026-12-10" }]);
});

test("HEY-52: a reviewer's ask is answered by the first later entry that answers it", () => {
  const asked = { ticket: "HEY-1", url, at };
  assert.deepEqual(answerToReview(description, asked, []), { answer: "Accept the departure of #48, Reading 2.", day: "2026-12-12" });
  assert.equal(answerToReview(description, { ...asked, at: Date.parse("2026-12-13T00:00:00Z") }, []), null, "an entry of an earlier day answers nothing");
  assert.equal(answerToReview("## Decisions (Ann, 2026-12-12)\n\n* **Decision:** use port 80 for #480", asked, []), null, "an unrelated entry, and another pull request's number");
  assert.equal(answerToReview("## Decisions (automatic answer, 2026-12-12)\n\n* **Decision:** accept #48", asked, []), null);
  const session = { key: "HEY-1", ask: `Decide on the plan decision of ${url}`, at, result: "keep the plan", answeredAt: at + 1000 };
  assert.deepEqual(answerToReview(description, asked, [session]), { answer: "keep the plan", day: "2026-12-10" });
  for (const other of [{ ...session, key: "HEY-2" }, { ...session, at: at - 1 }, { ...session, ask: "Decide on another" }]) {
    assert.equal(answerToReview("", asked, [other]), null);
  }
});

test("HEY-52: repeats of one question on one pull request are one case", () => {
  const plan = "- the parser reads only the first line\n- the writer never retries a push";
  const asks = [askAt("the parser reads only the first line", 2), askAt("the parser reads only the first line", 1), askAt("the writer never retries a push", 3)];
  assert.deepEqual(firstAsks(asks, () => plan).map((each) => each.at), [1, 3]);
  assert.deepEqual(firstAsks(asks, planless).map((each) => each.at), [1], "with no plan, one for the pull request");
});

test("HEY-52: a pull request's description is read as it stood when the reviewer asked", () => {
  const edits = [{ at: 30, body: "after" }, { at: 10, body: "first" }, { at: 20, body: "then" }];
  assert.equal(bodyAt("now", edits, 25), "then");
  assert.equal(bodyAt("now", edits, 5), "first");
  assert.equal(bodyAt("now", [], 5), "now");
});

test("HEY-52: an undated Decisions section, such as a plan's own, stays in what the model reads", () => {
  const plan = "## Decisions made without a person\n\n- keep it\n\n## Decisions (Ann, 2026-12-12)\n\n* **Decision:** later";
  assert.equal(withoutDecisionsFrom(plan, "2026-12-10"), "## Decisions made without a person\n\n- keep it");
});

test("HEY-52: an entry that says it was made before the reviewer asked answers nothing", () => {
  const asked = { ticket: "HEY-1", url, at };
  assert.equal(answerToReview(entry("Ann, 08:30: departure accepted on #48."), asked, []), null);
  assert.equal(answerToReview(entry("Ann, 09:30: departure accepted on #48."), asked, [])?.day, "2026-12-10");
  const nextDay = entry("Ann, 08:30: departure accepted on #48.").replace("12-10", "12-11");
  assert.equal(answerToReview(nextDay, asked, [])?.day, "2026-12-11", "an earlier clock time on a later day is later");
});

test("HEY-52: an agent's entry, a remark that only says what something accepts, and an ask about something else answer no review", () => {
  const asked = { ticket: "HEY-1", url, at };
  for (const who of ["the planner", "HEY-91's worker", "the board"]) {
    assert.equal(answerToReview(`## Decisions (${who}, 2026-12-11)\n\n* **Decision:** departure accepted`, asked, []), null, who);
  }
  assert.equal(answerToReview("## Decisions (Ann, 2026-12-11)\n\n* **Decision:** the CLI accepts a flag", asked, []), null);
  const session = { key: "HEY-1", ask: `Push the fix for ${url}`, at: at + 1, result: "Pushed", answeredAt: at + 1000 };
  assert.equal(answerToReview("", asked, [session]), null);
  const earlier = { ...session, ask: `The reviewer of ${url} says needs a decision`, at: at - 1 };
  assert.equal(answerToReview("", asked, [earlier]), null, "asked before the review was posted");
});
