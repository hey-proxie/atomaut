/** HEY-497: the figures of "How work flows" are those of `retro` for the same board state, and no other */
import assert from "node:assert/strict";
import { test } from "node:test";
import { flowFigures } from "./flow-figures.ts";
import { answerOf, APP, PERIOD, valuesOf, WEB } from "./flow-figures.test.support.ts";
import type { FlowReads } from "./flow-figures.types.ts";

const HOUR = 3_600_000;
const NONE: FlowReads = { own: null, github: null, repositories: [APP, WEB], limits: null, deploy: null, now: PERIOD.until };
const figures = (more: Partial<FlowReads> = {}) => flowFigures("h", { ...NONE, own: answerOf(), github: answerOf(), ...more });

const STAGES = { queued: "queued", planning: "planning", building: "building", "waiting on files": "waiting_on_files", "opened to first review": "opened_to_first_review", "last approval to merged": "last_approval_to_merged" } as const;

test("each stage's median, 9 in 10 and count are the answer's, and a median of nothing is not sent", () => {
  const app = answerOf().time.find(({ repository }) => repository === APP)!.figures;
  const sent = figures();
  const expected = Object.entries(STAGES).flatMap(([name, stage]) => {
    const found = app.find((figure) => figure.name === name)!;
    return found.median === null ? [] : [`${APP} ${stage} median = ${found.median / 1000}`, `${APP} ${stage} nine_in_ten = ${found.p9! / 1000}`];
  });
  assert.deepEqual(valuesOf(sent, "atomaut_stage_seconds"), expected.toSorted((one, two) => one.localeCompare(two)));
  assert.equal(app.find(({ name }) => name === "last approval to merged")!.median, null);
  const runs = Object.entries(STAGES).map(([name, stage]) => `${APP} ${stage} = ${app.find((figure) => figure.name === name)!.count}`);
  assert.deepEqual(valuesOf(sent, "atomaut_stage_runs"), runs.toSorted((one, two) => one.localeCompare(two)));
  assert.ok(valuesOf(sent, "atomaut_stage_seconds").includes(`${APP} queued median = ${24 * 60}`));
});

test("merged, sent back and failed checks count pull requests, and a repository the board names is 0", () => {
  assert.deepEqual(valuesOf(figures(), "atomaut_pulls_7d"), [
    `${APP} failed_checks = 1`, `${APP} merged = 2`, `${APP} sent_back = 2`, `${WEB} failed_checks = 0`, `${WEB} merged = 0`, `${WEB} sent_back = 0`,
  ]);
});

test("an answer that is not whole says nothing of a repository it does not mention", () => {
  const partial = answerOf({ notRead: ["send-backs: not read"] });
  assert.deepEqual(valuesOf(figures({ own: partial, github: partial }), "atomaut_pulls_7d"), [`${APP} failed_checks = 1`, `${APP} merged = 2`, `${APP} sent_back = 2`]);
});

test("a send-back of a pull request with no readable repository keeps retro's own label", () => {
  const own = answerOf({ sendBacks: [{ url: "somewhere", kind: "review", at: PERIOD.since, head: "h" }] as never, repositories: [] });
  assert.ok(valuesOf(figures({ own, github: null, repositories: [] }), "atomaut_pulls_7d").includes("(repository not known) sent_back = 1"));
});

/** The result of each pull request figure sent at `now`, with `more` of the reads changed. */
const sent = (now: number, more: Partial<FlowReads> = {}) => valuesOf(figures({ now, ...more }), "atomaut_pulls_7d").map((line) => wordOf(line));

/** The second word of `line`. */
const wordOf = (line: string): string => line.slice(line.indexOf(" ") + 1, line.indexOf(" ", line.indexOf(" ") + 1));

test("an answer over 2 hours old is not sent, each on its own", () => {
  assert.equal(sent(PERIOD.until + 2 * HOUR).length, 6);
  assert.deepEqual(sent(PERIOD.until + 2 * HOUR + 1), []);
  const later = answerOf();
  assert.deepEqual([...new Set(sent(PERIOD.until + 2 * HOUR + 1, { own: { ...later, until: PERIOD.until + 2 * HOUR } }))], ["sent_back"]);
});

test("the board's own answer gives the board's stages and sent back; GitHub's gives its stages, merged and failed checks", () => {
  const stages = (more: Partial<FlowReads>) => new Set(valuesOf(figures(more), "atomaut_stage_runs").map((line) => wordOf(line)));
  assert.deepEqual(stages({ github: null }), new Set(["queued", "planning", "building", "waiting_on_files"]));
  assert.deepEqual(stages({ own: null }), new Set(["opened_to_first_review", "last_approval_to_merged"]));
  assert.deepEqual(valuesOf(figures({ own: null }), "atomaut_pulls_7d").filter((line) => line.includes("sent_back")), []);
});

test("no ticket key, title or pull request number is sent", () => {
  const written = JSON.stringify(figures());
  assert.doesNotMatch(written, /T-1|#\d|pull\//);
});
