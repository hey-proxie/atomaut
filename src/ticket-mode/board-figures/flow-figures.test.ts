/** HEY-497: the figures of "How work flows" are those of `retro` for the same board state, and no other */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { answerOf, APP, PERIOD, valuesOf, WEB } from "./flow-figures.test.support.ts";
import { flowFigures } from "./flow-figures.ts";
import type { FlowReads } from "./flow-figures.types.ts";

const HOUR = 3_600_000;
const NONE: FlowReads = { own: null, github: null, repositories: [APP, WEB], limits: null, claude: null, deploy: null, now: PERIOD.until };
const figures = (more: Partial<FlowReads> = {}) => flowFigures("h", { ...NONE, own: answerOf(), github: answerOf(), ...more });

const STAGES = { queued: "queued", planning: "planning", building: "building", "waiting on files": "waiting_on_files", "opened to first review": "opened_to_first_review", "last approval to merged": "last_approval_to_merged" } as const;

test("each stage's median, 9 in 10 and count are the answer's, and a median of nothing is not sent", () => {
  const app = present(answerOf().time.find(({ repository }) => repository === APP), "the time figures of the app repository").figures;
  const sent = figures();
  const expected = Object.entries(STAGES).flatMap(([name, stage]) => {
    const found = present(app.find((figure) => figure.name === name), "the stage figure of the current stage");
    return found.median === null ? [] : [`${APP} ${stage} median = ${found.median / 1000}`, `${APP} ${stage} nine_in_ten = ${present(found.p9, "the nine in ten of the stage") / 1000}`];
  });
  assert.deepEqual(valuesOf(sent, "atomaut_stage_seconds"), expected.toSorted((one, two) => one.localeCompare(two)));
  assert.equal(present(app.find(({ name }) => name === "last approval to merged"), "the last approval to merged figure").median, null);
  const runs = Object.entries(STAGES).map(([name, stage]) => `${APP} ${stage} = ${present(app.find((figure) => figure.name === name), "the stage figure of the current stage").count}`);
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

test("HEY-678: each skill's sessions and the units of each part are sent whole, with no ticket key, until the read is over 2 hours old", () => {
  const parts = { instructions: 10.4, carried: 200.6, code: 30, output: 5, helpers: 0 };
  const skills = { until: PERIOD.until, rows: [{ skill: "clean-code-review", sessions: 3, parts }] };
  const sent = figures({ skills, now: PERIOD.until + 2 * HOUR });
  assert.deepEqual(valuesOf(sent, "atomaut_skill_sessions_7d"), ["clean-code-review = 3"]);
  assert.deepEqual(valuesOf(sent, "atomaut_skill_tokens_7d"),
    ["clean-code-review carried = 201", "clean-code-review code = 30", "clean-code-review helpers = 0", "clean-code-review instructions = 10", "clean-code-review output = 5"]);
  const written = sent.filter(({ labels }) => String(labels.__name__).startsWith("atomaut_skill_"));
  assert.deepEqual([...new Set(written.flatMap(({ labels }) => Object.keys(labels)))].toSorted((one, two) => one.localeCompare(two)), ["__name__", "host", "part", "skill"]);
  const old = figures({ skills, now: PERIOD.until + 2 * HOUR + 1 });
  assert.deepEqual([...valuesOf(old, "atomaut_skill_sessions_7d"), ...valuesOf(old, "atomaut_skill_tokens_7d")], []);
});

test("each window that counts is sent with its labels, its use as check_in rounds it and its reset in seconds", () => {
  const reading = { at: PERIOD.until, fiveHour: { usedPercent: 33.6, resetsAt: PERIOD.until + HOUR }, week: { usedPercent: 61, resetsAt: PERIOD.until + 2 * HOUR } };
  const sent = figures({ limits: { limits: { kind: "read", ...reading }, fallback: false, pace: { fiveHour: "lasts", week: "lasts" } } });
  assert.deepEqual(valuesOf(sent, "atomaut_allowance_used_percent"), ["codex five_hour = 34", "codex week = 61"]);
  assert.deepEqual(valuesOf(sent, "atomaut_allowance_resets_at_seconds"), [`codex five_hour = ${(PERIOD.until + HOUR) / 1000}`, `codex week = ${(PERIOD.until + 2 * HOUR) / 1000}`]);
});

test("only removals for failed checks count as failed checks", () => {
  const { tallies } = answerOf();
  const others = [{ section: "queue", name: "manual" }, { section: "reason", name: "failed_checks" }].map((each) => ({ ...each, count: 1, runs: [`${APP}#7`], before: null }));
  const github = { ...answerOf(), tallies: [...tallies, ...others] as never };
  assert.ok(valuesOf(figures({ github }), "atomaut_pulls_7d").includes(`${APP} failed_checks = 1`));
});

test("HEY-497: Claude's windows are sent beside Codex's, each by the age of its own reading", () => {
  const claude = { fiveHour: { usedPercent: 41.6, resetsAt: PERIOD.until + 3_600_000, at: PERIOD.until }, week: { usedPercent: 10, resetsAt: PERIOD.until + 3_600_000, at: PERIOD.until - 4 * 3_600_000 } };
  const sent = figures({ claude });
  assert.deepEqual(valuesOf(sent, "atomaut_allowance_used_percent"), ["claude five_hour = 42"]);
  assert.deepEqual(valuesOf(sent, "atomaut_allowance_resets_at_seconds"), [`claude five_hour = ${claude.fiveHour.resetsAt / 1000}`]);
});

test("HEY-497: a Codex reading over 3 hours old sends no window", () => {
  const reading = { at: PERIOD.until - 4 * 3_600_000, fiveHour: { usedPercent: 20, resetsAt: PERIOD.until + 3_600_000 }, week: { usedPercent: 40, resetsAt: PERIOD.until + 3_600_000 } };
  const sent = figures({ limits: { limits: { kind: "read", ...reading }, fallback: false, pace: { fiveHour: "lasts", week: "lasts" } } });
  assert.deepEqual(valuesOf(sent, "atomaut_allowance_used_percent"), []);
});
