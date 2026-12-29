import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { PLAN_FILE_BYTES } from "../pool-settle/pool-outcome.ts";
import { currentPlanOf } from "../pool-ticket-text/plan-file-reading.ts";
import { descriptionHash } from "../ticket-source/ticket-read.ts";
import { titleOfDownload } from "./current-plan.ts";
import { stampedPlan } from "./plan-stamp.ts";

const EARLY = "2026-12-29T14:42:00.000Z";
const LATE = "2026-12-29T14:50:00.000Z";

/** A plan stamped with `updatedAt`, and with `ticketRead` when given. */
const stamped = (updatedAt: string, ticketRead?: string): string =>
  stampedPlan("# Plan\n", { updatedAt, ticketRead, hash: descriptionHash("Fit."), files: [], description: "Fit." });

/** The files `texts` (name to text) written into a folder of their own, each with the file time `minutes` after the epoch given for it, 0 otherwise. */
function written(texts: Readonly<Record<string, string>>, minutes: Readonly<Record<string, number>> = {}): string[] {
  const directory = temporaryDirectory("current-plan-");
  return Object.entries(texts).map(([name, text]) => {
    const path = join(directory, name);
    writeFileSync(path, text);
    utimesSync(path, (minutes[name] ?? 0) * 60, (minutes[name] ?? 0) * 60);
    return path;
  });
}

const current = (files: readonly string[]): string | null => {
  const found = currentPlanOf(files, "plan");
  return found === null ? null : basename(found);
};

test("HEY-587: the later stamp wins whichever name sorts first, and over the newer file time", () => {
  for (const [older, newer] of [["a-plan.md", "b-plan.md"], ["b-plan.md", "a-plan.md"]]) {
    const eitherOrder = written({ [older]: stamped(EARLY, EARLY), [newer]: stamped(LATE, LATE) }, { [older]: 9 });
    assert.equal(current(eitherOrder), newer);
  }
});

test("HEY-587: a stamp's ticket read counts before when the ticket was updated, and a stamp without one counts by the update", () => {
  const readLater = written({ "b-plan.md": stamped(LATE), "a-plan.md": stamped(EARLY, "2026-12-29T15:00:00.000Z") });
  assert.equal(current(readLater), "a-plan.md");
  const updatedLater = written({ "a-plan.md": stamped(LATE), "b-plan.md": stamped(EARLY, EARLY) });
  assert.equal(current(updatedLater), "a-plan.md");
});

test("HEY-587: times are compared as times, not as strings", () => {
  const zoned = written({ "a-plan.md": stamped("2026-12-29T15:00:00+00:00"), "b-plan.md": stamped("2026-12-29T16:00:00+02:00") });
  assert.equal(current(zoned), "a-plan.md");
});

test("HEY-587: a stamped plan comes before an unstamped one, even one whose stamp holds no time", () => {
  const timeless = written({ "a-plan.md": stampedPlan("# Plan\n", { updatedAt: null, hash: descriptionHash("Fit."), files: [], description: "Fit." }), "b-plan.md": "# Plan\n" }, { "b-plan.md": 9 });
  assert.equal(current(timeless), "a-plan.md");
});

test("HEY-587: with no stamp, or equal times, the newest file wins, and then the last name", () => {
  const newerFile = written({ "a-plan.md": "# Plan\n", "b-plan.md": "# Plan\n" }, { "a-plan.md": 2, "b-plan.md": 1 });
  assert.equal(current(newerFile), "a-plan.md");
  const sameFileTime = written({ "b-plan.md": "# Plan\n", "a-plan.md": "# Plan\n" });
  assert.equal(current(sameFileTime), "b-plan.md");
  const sameStamp = written({ "a-plan.md": stamped(EARLY), "b-plan.md": stamped(EARLY) }, { "a-plan.md": 1 });
  assert.equal(current(sameStamp), "a-plan.md");
});

test("HEY-587: the title is matched, not the download's name, and only a plan within its size is picked", () => {
  assert.equal(titleOfDownload("/d/attachment-3-attachment-1-x.md"), "attachment-1-x.md");
  const [downloaded] = written({ "attachment-1-NBF-plan.md": "# Plan\n" });
  assert.equal(currentPlanOf([downloaded], "^NBF"), downloaded);
  const notPlans = written({ "notes.md": stamped(LATE) });
  assert.equal(current(notPlans), null);
  const oversized = written({ "a-plan.md": "# Plan\n", "b-plan.md": `${stamped(LATE)}${"x".repeat(PLAN_FILE_BYTES)}` });
  assert.equal(current(oversized), "a-plan.md");
  assert.equal(current([]), null);
});

test("HEY-587: a candidate that cannot be read is an error naming it, not the other plan", () => {
  const [readable] = written({ "a-plan.md": "# Plan\n" });
  const unreadable = join(temporaryDirectory("current-plan-"), "b-plan.md");
  mkdirSync(unreadable);
  assert.throws(() => currentPlanOf([readable, unreadable], "plan"), /its plan file b-plan\.md could not be read/);
});
