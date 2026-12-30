/**
 * `src/readings/dora.ts`, a11ign/agent-org#1669: A VERSION `latest` HAS OVERTAKEN IS NOT A WAIT.
 *
 * A version never promoted was counted at its current age, so one that `latest` moved past a week ago grew by a day every day and dragged the median and max of
 * "next to latest" with the calendar. The rule now: a version with no promotion record and an id OLDER than `latest` (in version order, not publish time) is
 * `superseded`: counted apart, and in neither the median, the max nor the waiting count. Only a version NEWER than `latest` is genuinely waiting.
 *
 * THE POSITIVE CONTROL is `VERSIONS`: each of the two classes must be non-empty before anything else is read. A reader that counts an overtaken version as a
 * wait fails the median, the max and the superseded count; one that orders by text puts `1.9.0` after `1.10.0` and fails the classification.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { PromotionRecords, Readers, Release, Repository } from "../../dora/index.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { dora, waitOf } from "../../readings/dora.ts";
import { renderDora } from "../../readings/dora/report-text.ts";
import { measureRepository } from "../../readings/dora/repository-reading.ts";
import { numbersOf } from "../../readings/dora-reading.test.support.ts";

const NOW = Date.parse("2026-10-07T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const SHA = "0123456789abcdef0123456789abcdef01234567";
const WIDGETS: Repository = { repo: "acme/widgets", release: { kind: "npm", package: "widgets" }, releasablePaths: ["src/"] };

/**
 * The line `release.yml`'s `promotion-record` job appends.
 * @param at the time the version was promoted, as an ISO string
 */
const promotedAt = (at: string) => `Promoted to latest: ${at} (qualification read on ${SHA})`;
const notes = (at?: string) => `## Changes\n\n- something shipped${at === undefined ? "" : `\n\n${promotedAt(at)}\n`}`;

const release = (id: string, publishedAt: string) => ({ id, publishedAt, commit: null, deprecated: false });
const VERSIONS = [
  release("1.0.0", "2026-10-01T00:00:00Z"),
  release("1.9.0", "2026-10-02T00:00:00Z"),
  release("1.10.0", "2026-10-03T00:00:00Z"),
  release("1.11.0", "2026-10-05T00:00:00Z"),
  release("1.2.1", "2026-10-06T00:00:00Z"),
];
const WORLD = {
  latest: "1.10.0",
  notes: { "1.0.0": notes(), "1.9.0": notes(), "1.10.0": notes("2026-10-03T01:00:00Z"), "1.11.0": notes(), "1.2.1": notes() },
};
const OVERTAKEN = ["1.0.0", "1.9.0", "1.2.1"];

const measure = (releases: Release[], records: PromotionRecords, now = NOW) =>
  measureRepository(WIDGETS, readersOf(releases, records), { now: now });
function readersOf(releases: Release[], records: PromotionRecords): Readers {
  return { releases: () => releases, mergedPrs: () => [], regressions: () => [], range: () => null, promotions: () => records };
}
const atOf = (r: ReturnType<typeof release>) => ({ ...r, at: Date.parse(r.publishedAt) });

test("(1) each version is classed by version order: overtaken ones superseded, the newer one waiting, the promoted one promoted", () => {
  const states = Object.fromEntries(VERSIONS.map((v) => [v.id, waitOf({ release: atOf(v), records: WORLD, now: NOW }).state]));
  const overtaken = Object.keys(states).filter((id) => states[id] === "superseded");
  const waiting = Object.keys(states).filter((id) => states[id] === "unpromoted");
  assert.ok(overtaken.length > 0, "the fixture must hold an overtaken version");
  assert.ok(waiting.length > 0, "the fixture must hold a genuinely waiting version");
  assert.deepEqual(overtaken.toSorted(compareCodeUnits), [...OVERTAKEN].toSorted(compareCodeUnits), "1.9.0 is older than 1.10.0 in version order though it reads later as text; 1.2.1 was published after latest yet is older than it");
  assert.deepEqual(waiting, ["1.11.0"]);
  assert.equal(states["1.10.0"], "promoted");
});

test("(2) the median and max of the wait leave the overtaken versions out; the waiting one is counted at its current age", () => {
  const promotionLeadTime = numbersOf(measure(VERSIONS, WORLD).promotionLeadTime);
  assert.equal(promotionLeadTime.versions, 5);
  assert.equal(promotionLeadTime.superseded, 3, "1.0.0, 1.9.0 and 1.2.1 are overtaken by 1.10.0");
  assert.equal(promotionLeadTime.unpromoted, 1, "only 1.11.0 is waiting");
  assert.equal(promotionLeadTime.oldestUnpromotedMinutes, 48 * 60, "1.11.0 was published 2026-10-05T00:00Z and NOW is 2026-10-07T00:00Z");
  assert.equal(promotionLeadTime.medianMinutes, (60 + 48 * 60) / 2, "median of the promoted 60 minutes and the waiting 2880 minutes");
  assert.equal(promotionLeadTime.maxMinutes, 48 * 60, "a superseded 1.0.0 counted at its age would read 6 days here");
  const printed = renderDora(dora({ repositories: [WIDGETS], readers: readersOf(VERSIONS, WORLD), now: NOW })).join("\n");
  assert.match(printed, /Lead time, next to latest .*: median 1d00h, max 2d00h over 5 versions, 1 UNPROMOTED \(counted at current age; oldest 2d00h\), 3 superseded/);
});

test("(3) aging: an overtaken version does not move the median or max as the calendar moves on", () => {
  const settled = VERSIONS.filter((v) => v.id !== "1.11.0");
  const settledWorld = { latest: "1.10.0", notes: Object.fromEntries(Object.entries(WORLD.notes).filter(([id]) => id !== "1.11.0")) };
  const now = numbersOf(measure(settled, settledWorld, NOW).promotionLeadTime);
  const aged = numbersOf(measure(settled, settledWorld, NOW + 3 * DAY).promotionLeadTime);
  assert.equal(aged.medianMinutes, now.medianMinutes, "the promoted version is the only wait and does not age");
  assert.equal(aged.maxMinutes, now.maxMinutes);
  assert.equal(aged.superseded, now.superseded, "the overtaken versions are still overtaken three days on");

  const withWaiting = numbersOf(measure(VERSIONS, WORLD, NOW).promotionLeadTime);
  const agedWithWaiting = numbersOf(measure(VERSIONS, WORLD, NOW + 3 * DAY).promotionLeadTime);
  assert.equal(present(agedWithWaiting.maxMinutes, "the later longest wait") - present(withWaiting.maxMinutes, "the longest wait"), 3 * 24 * 60);
});

test("(4) a window of overtaken versions only: the median is undefined, with the reason, and not a number built from nothing", () => {
  const inWindow = VERSIONS.filter((v) => OVERTAKEN.includes(v.id));
  const records = { latest: "1.10.0", notes: Object.fromEntries(OVERTAKEN.map((id) => [id, notes()])) };
  const promotionLeadTime = numbersOf(measure(inWindow, records).promotionLeadTime);
  assert.equal(promotionLeadTime.superseded, 3);
  assert.equal(promotionLeadTime.medianMinutes, null);
  assert.match(present(promotionLeadTime.undefinedBecause, "the reason"), /overtaken by `latest`: none is promoted or waiting/);
});
