/**
 * The refusal reported is the first one the reader must fix: a later one would send them to widen a window when nobody wrote the paragraph.
 * An edition lookup that fails refuses rather than rendering.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { document, LATE_EDITION_CUTOFF, LATE_EDITION_EARLIEST, lateEditionRefusal, minutesOfDay } from "../board/board-document.ts";
import { foundByChairman } from "../decisions/found-by-chairman.ts";
import { present } from "../lib/present.ts";
import { trackedTopLevelDirectories } from "../specs/region-paths.ts";

/** The renderer reads `packages/cli/package.json` for a11ign's CLI version, which the fixture project does not have, so the subtest skips there. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "document() reads packages/cli/package.json, a11ign's CLI version, which the fixture project does not have";

const ok = {
  summary: { text: "Written at 08:05 on 9 September.\n\nSomething happened." },
  stated: "08:05",
  editionExists: false,
  londonNow: "08:25",
};

test("a summary written at 08:05, no release, 08:25 London: it renders", () => {
  assert.equal(lateEditionRefusal(ok), null);
});

test("the document says of ITSELF that it is late, in its own header", { skip: SKIP_FIXTURE }, () => {
  const base = {
    since: "2026-01-01T00:00:00Z", all: [], open: [], closed: [], milestones: [], release: null,
    merges: [], unpushed: 0, strays: [], latestGate: null, gateIsFresh: false, foundByChairman: foundByChairman([], new Date()),
    fleetHours: { status: "not instrumented", note: "no total exists." }, achievements: [],
  };
  const md = document(base as never, { text: "x" }, { lateAt: "08:25" });
  assert.match(md, /\*\*LATE EDITION, published 08:25\.\*\*/);
  assert.doesNotMatch(document(base as never, { text: "x" }), /LATE EDITION/,
    "an ordinary render must carry no such header, or the header stops being read");
});

test("MUTATION 1: with no summary it refuses, and does not report it as a timing problem", () => {
  const refusal = present(lateEditionRefusal({ ...ok, summary: null }), "the late edition refusal with no summary");
  assert.match(refusal, /no summary for today/);
  assert.doesNotMatch(refusal, /cut-off/,
    "a missing summary reported as 'too late' has somebody widening a window over a paragraph nobody wrote");
});

test("MUTATION 2a: a summary that states no time refuses, naming the line it needs", () => {
  const refusal = present(lateEditionRefusal({ ...ok, stated: null }), "the late edition refusal for a summary with no time");
  assert.match(refusal, /does not say when it was written/);
  assert.match(refusal, /Written at HH:MM/);
});

test("MUTATION 2b: a summary written INSIDE the normal window is not a late edition", () => {
  const refusal = present(lateEditionRefusal({ ...ok, stated: "07:25" }), "the late edition refusal for a 07:25 summary");
  assert.match(refusal, /inside the normal window/);
  assert.match(refusal, /run the ordinary render/,
    "a reader following this must be sent to the path that works, not just refused");
});

test("MUTATION 2c: 07:30 exactly is inside the normal window; 07:31 is not", () => {
  assert.match(present(lateEditionRefusal({ ...ok, stated: "07:29" }), "the late edition refusal for a 07:29 summary"), /inside the normal window/);
  assert.equal(lateEditionRefusal({ ...ok, stated: "07:31" }), null);
  assert.equal(minutesOfDay("07:30"), LATE_EDITION_EARLIEST);
});

test("MUTATION 3: with today's edition present it refuses and NAMES republish", () => {
  const refusal = present(lateEditionRefusal({ ...ok, editionExists: true }), "the late edition refusal when today's edition exists");
  assert.match(refusal, /already exists/);
  assert.match(refusal, /`republish`/,
    "the two paths are disjoint on purpose — one creates, one replaces — so the refusal must hand over");
});

test("MUTATION 4: at 12:00 London it refuses; at 11:59 it renders", () => {
  assert.equal(lateEditionRefusal({ ...ok, londonNow: "11:59" }), null);
  const refusal = present(lateEditionRefusal({ ...ok, londonNow: "12:00" }), "the late edition refusal at 12:00 London time");
  assert.match(refusal, /past the 12:00 cut-off/);
  assert.match(refusal, /must not arrive in the evening/);
  assert.equal(minutesOfDay("12:00"), LATE_EDITION_CUTOFF);
});

test("an unreadable London time refuses rather than guessing", () => {
  assert.match(present(lateEditionRefusal({ ...ok, londonNow: "eight" }), "the late edition refusal for an unreadable London time"), /could not read the London time/);
});

test("the refusals are ordered so each sends the reader somewhere DIFFERENT", () => {
  const refusal = present(lateEditionRefusal({ summary: null, stated: null, editionExists: true,
    londonNow: "23:00" }), "the late edition refusal with every check failing");
  assert.match(refusal, /no summary for today/);
});

test("minutesOfDay parses HH:MM and refuses anything else", () => {
  assert.equal(minutesOfDay("00:00"), 0);
  assert.equal(minutesOfDay("23:59"), 23 * 60 + 59);
  for (const bad of ["24:00", "08:60", "8:05", "0805", "", null, undefined]) {
    assert.equal(minutesOfDay(bad as never), null, `${bad} is not a time`);
  }
});
