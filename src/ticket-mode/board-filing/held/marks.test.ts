/**
 * HEY-160: a person's marks on held filings are written beside the file, read back, and refused when the file is not theirs
 */
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { isMarked, isTicketKey, loadMarks, marksPath, NO_MARKS, releasedIds, saveMarks, withDismissed, withMerged, withReleased } from "./marks.ts";

test("HEY-160: no file is no marks, and marks are written to a temporary file and renamed over the old one", () => {
  const directory = temporaryDirectory("filing-marks-");
  assert.deepEqual(loadMarks(directory), NO_MARKS);
  const marks = withMerged(withDismissed(withReleased(NO_MARKS, "found:A:1", 10), ["found:B:2"], { at: 20, reason: "not a defect" }), ["found:C:3"], "found:A:1");
  saveMarks(directory, marks);
  assert.deepEqual(loadMarks(directory), marks);
  assert.equal(existsSync(`${marksPath(directory)}.next`), false);
});

test("HEY-160: a marks file that is not the marks THROWS, so a dismissed finding is never filed for a file that could not be read", () => {
  const directory = temporaryDirectory("filing-marks-bad-");
  writeFileSync(marksPath(directory), JSON.stringify({ released: [], dismissed: {}, merged: {} }));
  assert.throws(() => loadMarks(directory), /is not the board's record of marked filings/);
  writeFileSync(marksPath(directory), "{");
  assert.throws(() => loadMarks(directory));
});

test("HEY-160: the ids to file past the cap are those released and those a merge names as its target, and not one dismissed or merged away", () => {
  const marks = withMerged(withDismissed(withReleased(NO_MARKS, "found:A:1", 1), ["found:D:4"], { at: 2, reason: "r" }), ["found:B:2", "found:D:4"], "found:A:1");
  assert.deepEqual([...releasedIds(marks)], ["found:A:1"]);
  assert.deepEqual([...releasedIds(withMerged(NO_MARKS, ["found:B:2"], "HEY-9"))], [], "a merge into a ticket's key releases nothing");
});

test("HEY-160: an id is marked when it is released, dismissed or merged away, and a key is a letter-digit prefix, a hyphen and a number", () => {
  const marks = withMerged(withDismissed(withReleased(NO_MARKS, "r", 1), ["d"], { at: 2, reason: "x" }), ["m"], "r");
  assert.deepEqual(["r", "d", "m", "other"].map((id) => isMarked(marks, id)), [true, true, true, false]);
  assert.deepEqual(["HEY-160", "A11-9", "found:HEY-1:aa", "HEY-", "160"].map(isTicketKey), [true, true, false, false, false]);
});

test("HEY-720: a dismissal keeps a list of places, and any other value there is no marks file", () => {
  const directory = temporaryDirectory("filing-marks-places-");
  const marks = withDismissed(NO_MARKS, ["same-reason:P-1:timing"], { at: 1, reason: "r", places: ["a"] });
  saveMarks(directory, marks);
  assert.deepEqual(loadMarks(directory), marks);
  for (const places of ["a", [5], null]) {
    writeFileSync(marksPath(directory), JSON.stringify({ released: {}, dismissed: { x: { at: 1, reason: "r", places } }, merged: {} }));
    assert.throws(() => loadMarks(directory), /is not the board's record of marked filings/, JSON.stringify(places));
  }
});
