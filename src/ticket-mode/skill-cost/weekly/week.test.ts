/** HEY-678: what each skill cost the ticket sessions of a week, each finished file read once */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { transcriptOf, turn, writeAt } from "./week.test.support.ts";
import { skillWeekOf } from "./week.ts";
import type { KeptSessions } from "./week.types.ts";

const SINCE = Date.parse("2026-12-25T00:00:00Z");
const NOW = SINCE + 3_600_000;

const week = (root: string, kept: KeptSessions = new Map()) => skillWeekOf({ root, since: SINCE, kept });

/** Each of the `skills`' sessions and units, by name. */
const figures = ({ skills }: ReturnType<typeof week>) => skills.map(({ skill, sessions, parts }) =>
  [skill, sessions, Object.values(parts).reduce((sum, units) => sum + units, 0)] as const).toSorted(([a], [b]) => a.localeCompare(b));

const review = (id: string, input: number) => turn(id, input, { skills: ["clean-code-review"] });

test("a skill's units are added over its calls, models and sessions, and a session that used it counts once", () => {
  const root = temporaryDirectory("skill-week-");
  writeAt(transcriptOf(root, "T-1"), review("m1", 100) + turn("m2", 10, { model: "claude-sonnet-5-6" }) + review("m3", 1000), NOW);
  writeAt(transcriptOf(root, "T-2"), review("m4", 10_000), NOW);
  assert.deepEqual(figures(week(root)), [["clean-code-review", 2, 11_110]]);
});

test("a skill called inside create-ticket has a row that says so", () => {
  const root = temporaryDirectory("skill-week-");
  writeAt(transcriptOf(root, "T-1"), turn("m1", 100, { skills: ["create-ticket"] }) + turn("m2", 100, { skills: ["grilling"] }), NOW);
  assert.deepEqual(figures(week(root)).map(([skill]) => skill), ["create-ticket", "grilling (inside create-ticket)"]);
});

test("a file of the same size and time is not read again; a change of the transcript or of a helper's is", () => {
  const root = temporaryDirectory("skill-week-");
  const file = transcriptOf(root, "T-1");
  writeAt(file, review("m1", 100), NOW);
  const first = week(root);
  writeAt(file, review("m1", 900), NOW);
  const unchanged = week(root, first.kept);
  assert.deepEqual(figures(unchanged), [["clean-code-review", 1, 100]]);
  writeAt(file, review("m1", 900), NOW + 1000);
  const touched = week(root, unchanged.kept);
  assert.deepEqual(figures(touched), [["clean-code-review", 1, 900]]);
  writeAt(file, review("m1", 5000), NOW + 1000);
  const grown = week(root, touched.kept);
  assert.deepEqual(figures(grown), [["clean-code-review", 1, 5000]]);
  writeAt(join(file.slice(0, -".jsonl".length), "subagents", "agent-a.jsonl"), turn("h1", 7), NOW);
  assert.deepEqual(week(root, grown.kept).skills.map(({ parts }) => [parts.carried, parts.helpers]), [[5000, 7]]);
});

test("a session last changed before the time asked for is left out, and is not kept", () => {
  const root = temporaryDirectory("skill-week-");
  writeAt(transcriptOf(root, "T-1"), review("m1", 100), NOW);
  const { kept } = week(root);
  writeAt(transcriptOf(root, "T-1"), review("m1", 100), SINCE - 1000);
  const later = week(root, kept);
  assert.deepEqual([later.skills, later.kept.size], [[], 0]);
});

test("a host with no transcripts folder has no skill, and a folder that cannot be listed fails the read", () => {
  const home = temporaryDirectory("skill-week-");
  assert.deepEqual(week(join(home, "none")).skills, []);
  writeFileSync(join(home, "file"), "");
  assert.throws(() => week(join(home, "file")), /ENOTDIR/);
});

test("a transcript that cannot be read is not counted as 0, is named once, and is counted once it can be read", { skip: process.getuid?.() === 0 }, () => {
  const root = temporaryDirectory("skill-week-");
  writeAt(transcriptOf(root, "T-1"), review("m1", 100), NOW);
  writeAt(transcriptOf(root, "T-2"), review("m2", 100), NOW);
  chmodSync(transcriptOf(root, "T-2"), 0);
  const first = week(root);
  assert.deepEqual(figures(first), [["clean-code-review", 1, 100]]);
  assert.equal(first.unread.length, 1);
  assert.match(first.unread[0] ?? "", /^T-2 s1: /);
  const second = week(root, first.kept);
  assert.deepEqual(second.unread, []);
  chmodSync(transcriptOf(root, "T-2"), 0o600);
  assert.deepEqual(figures(week(root, second.kept)), [["clean-code-review", 2, 200]]);
});

test("a session whose helpers cannot be listed is left out and named, and the others are counted", { skip: process.getuid?.() === 0 }, () => {
  const root = temporaryDirectory("skill-week-");
  writeAt(transcriptOf(root, "T-1"), review("m1", 100), NOW);
  writeAt(transcriptOf(root, "T-2"), review("m2", 100), NOW);
  const helpers = join(transcriptOf(root, "T-2").slice(0, -".jsonl".length), "subagents");
  mkdirSync(helpers, { recursive: true });
  chmodSync(helpers, 0);
  const first = week(root);
  chmodSync(helpers, 0o700);
  assert.deepEqual(figures(first), [["clean-code-review", 1, 100]]);
  assert.match(first.unread.join("\n"), /^T-2 s1: EACCES/);
});
