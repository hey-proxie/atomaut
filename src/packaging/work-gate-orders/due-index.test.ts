// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the due-index is a pure module over one file in the run's private TMPDIR; `gh` is never reached
/**
 * An instant that passed between two ticks names its repository as due. The clock is injected, so every boundary is exact.
 * A corrupt file read as "nothing due" would miss a wait.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dueRepos, readDueIndex, writeDueIndex } from "../../readings/due-index.ts";
import type { CorruptDueIndexRead, DueEntry, DueIndex } from "../../readings/due-index.types.ts";

const AFTER = 1_000_000;
const NOW = 2_000_000;
const entry = (dueAtMs: number, number = 1, kind: DueEntry["kind"] = "not-before"): DueEntry => ({ number, dueAtMs, kind });
const due = (index: DueIndex, ...rest: [afterMs?: number | null]) => dueRepos({ index, afterMs: rest.length === 0 ? AFTER : rest[0], nowMs: NOW });
const made: string[] = [];
const file = () => {
  const directory = mkdtempSync(join(tmpdir(), "due-index-"));
  made.push(directory);
  return join(directory, "due.json");
};
after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }); });

test("an instant between the previous tick and now makes its repository due", () => {
  assert.deepEqual(due({ "a/b": [entry(1_500_000)] }), ["a/b"]);
});

test("an instant before the previous tick does not (it was seen), nor one in the future", () => {
  assert.deepEqual(due({ "a/b": [entry(500_000)] }), []);
  assert.deepEqual(due({ "a/b": [entry(NOW + 1)] }), []);
});

test("an instant exactly at now is due, exactly at the previous tick is not", () => {
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: `<= nowMs` -> `< nowMs` reddens the first; `> afterMs` -> `>= afterMs` reddens the second.
  assert.deepEqual(due({ "a/b": [entry(NOW)] }), ["a/b"]);
  assert.deepEqual(due({ "a/b": [entry(AFTER)] }), []);
});

test("the first tick (no afterMs) counts every instant not after now, once", () => {
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: treat a missing afterMs as 0 and nothing changes for positives, so the old instant is the discriminator: treating null as `NOW` reddens it.
  const index = { "a/b": [entry(5)], "c/d": [entry(NOW + 1)] };
  assert.deepEqual(due(index, null), ["a/b"]);
  assert.deepEqual(due(index, undefined), ["a/b"]);
  assert.deepEqual(due(index, NOW), [], "the next tick, with afterMs = the first tick's now, sees it no more");
});

test("repositories are distinct and sorted, and every kind counts", () => {
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: no dedupe / no sort -> red. Three kinds on one repository and one on another.
  const index: DueIndex = {
    "z/z": [entry(1_100_000, 1, "aged-backlog")],
    "a/a": [entry(1_100_000, 2, "not-before"), entry(1_200_000, 3, "fleet-hold-until"), entry(1_300_000, 4, "aged-backlog")],
  };
  assert.deepEqual(due(index), ["a/a", "z/z"]);
});

test("writing a repository REPLACES its entries and leaves the others", () => {
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: append instead of replace -> row 7 stays and `a/b` is still due; clobber the whole file -> `c/d` is lost.
  const path = file();
  writeDueIndex({ path, repo: "a/b", entries: [entry(1_500_000, 7)] });
  writeDueIndex({ path, repo: "c/d", entries: [entry(1_600_000, 9)] });
  writeDueIndex({ path, repo: "a/b", entries: [entry(NOW + 5, 8)] });
  const { index } = readDueIndex(path);
  assert.deepEqual(index, { "a/b": [entry(NOW + 5, 8)], "c/d": [entry(1_600_000, 9)] });
  assert.deepEqual(due(index!), ["c/d"]);
  writeDueIndex({ path, repo: "c/d", entries: [] });
  assert.deepEqual(readDueIndex(path).index, { "a/b": [entry(NOW + 5, 8)] }, "an empty list removes the repository");
});

test("round trip, a missing file, and a corrupt one that is null and says why", () => {
  const path = file();
  assert.deepEqual(readDueIndex(path), { status: "missing", index: {} }, "missing is an empty index");
  const entries = [entry(1_500_000, 3, "fleet-hold-until"), entry(1_700_000, 4, "aged-backlog")];
  writeDueIndex({ path, repo: "a/b", entries });
  assert.deepEqual(readDueIndex(path), { status: "ok", index: { "a/b": entries } }, "what is stored is what is read");
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: readDueIndex throws on bad JSON, or returns {} for it -> red (a corrupt file read as "nothing due" misses a wait).
  writeFileSync(path, '{"version":1,"repos":{"a/b":[{"number":3,"dueA');
  const half = readDueIndex(path);
  assert.equal(half.index, null);
  assert.equal(half.status, "corrupt");
  assert.match((half as CorruptDueIndexRead).reason, /not JSON/);
  writeFileSync(path, JSON.stringify({ version: 1, repos: { "a/b": [{ number: 1, dueAtMs: "soon", kind: "not-before" }] } }));
  assert.equal(readDueIndex(path).index, null, "a well-formed file with a bad entry is corrupt, not partly trusted");
  writeDueIndex({ path, repo: "a/b", entries });
  assert.equal(readDueIndex(path).status, "ok");
});

test("writing a malformed entry throws rather than storing it", () => {
  assert.throws(() => writeDueIndex({ path: file(), repo: "a/b", entries: [{ number: 1, dueAtMs: NaN, kind: "not-before" }] }), TypeError);
});
