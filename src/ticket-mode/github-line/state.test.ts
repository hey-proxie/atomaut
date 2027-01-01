/** HEY-690: when a hold on the line for GitHub's jobs begins and ends, what is judged, and that a restart keeps it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { lineAt, MIN } from "./line.test.support.ts";
import type { OrganisationLine } from "./line.types.ts";
import { afterReading, figuresOf, judged, readGithubLine, writeGithubLine } from "./state.ts";

const NOW = 1000 * MIN;
const read = (before: OrganisationLine | undefined, waited: readonly number[] | null) => judged(afterReading(before, waited === null ? null : lineAt(NOW, waited), NOW), 15);

test("HEY-690: a line that goes 14, 16, 14, 6, 4, 6, 14 minutes begins one hold and ends it once", () => {
  let held: OrganisationLine | undefined;
  const seen = [14, 16, 14, 6, 4, 6, 14].map((waited) => (held = read(held, [waited, waited])).isHolding === true);
  assert.deepEqual(seen, [false, true, true, true, false, false, false]);
});

test("HEY-690: exactly the threshold begins no hold, and exactly a third of it ends none", () => {
  assert.equal(read(undefined, [15, 15]).isHolding, undefined);
  assert.equal(read(read(undefined, [16, 16]), [5, 5]).isHolding, true);
});

test("HEY-690: one job that never gets a runner holds nothing, and its wait is still the longest shown", () => {
  const organisation = read(undefined, [600, 1]);
  assert.equal(organisation.isHolding, undefined);
  assert.deepEqual(organisation.figures, { running: 20, waiting: 2, longestMs: 600 * MIN, judgedMs: MIN });
});

test("HEY-690: a job that has waited over 24 hours is dead and left out", () => {
  assert.deepEqual(figuresOf(lineAt(NOW, [25 * 60, 25 * 60, 24 * 60, 2]), NOW), { running: 20, waiting: 2, longestMs: 24 * 60 * MIN, judgedMs: 2 * MIN });
});

test("HEY-690: a failed reading changes no hold and keeps the last whole figures with their time", () => {
  const held = read(undefined, [20, 20]);
  const unread = judged(afterReading(held, null, NOW + MIN), 15);
  assert.deepEqual([unread.isHolding, unread.isUnread, unread.readAt, unread.attemptedAt, unread.figures], [true, true, NOW, NOW + MIN, held.figures]);
  assert.equal(judged(afterReading(undefined, null, NOW), 15).isHolding, undefined);
  assert.equal(read(unread, [1, 1]).isUnread, undefined);
});

test("HEY-690: a threshold of 0 ends a hold, whatever was read last", () => {
  const unread = afterReading(read(undefined, [20, 20]), null, NOW);
  assert.equal(judged(unread, 0).isHolding, undefined);
  assert.equal(judged(read(undefined, [20, 20]), 0).isHolding, undefined);
});

test("HEY-690: a restart keeps the hold, and a file that is none is read as nothing", async () => {
  const stateDirectory = temporaryDirectory("github-line-");
  assert.equal(await readGithubLine(stateDirectory), undefined);
  const line = { organisations: { a11ign: read(undefined, [20, 20]) }, repositories: { one: "a11ign/one" }, minutes: 15 };
  await writeGithubLine(stateDirectory, line);
  assert.deepEqual(await readGithubLine(stateDirectory), line);
  await writeGithubLine(stateDirectory, {} as never);
  assert.equal(await readGithubLine(stateDirectory), undefined);
});
