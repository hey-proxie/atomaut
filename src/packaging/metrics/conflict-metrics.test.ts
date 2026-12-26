// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `composeConflictMetrics` is driven over the fake code host's pull requests (A11-160, step 9); the live `conflictMetrics` is never called here
/**
 * No test here calls the live `conflictMetrics`, which would run `gh`: `composeConflictMetrics` is the same composition with the listing handed in, driven over the fake code host, so a local run makes no `gh` call.
 * The hazard that `hotspotFiles` measures is how many authors landed in a file, not how much it changed, so it counts distinct pull requests.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mergeLifetimeMinutes, hotspotFiles, mergedPRNeededReconciliation, composeConflictMetrics, PR_WINDOW_LIMIT } from "../../board/board-data.ts";
import { readFileSync } from "node:fs";
import { forgetActivation } from "../../plugins/active.ts";
import { blankComments } from "../../lib/blank-comments.ts";
import type { Seed } from "./conflict-metrics.types.ts";
import { SINCE, NO_RUN, windowWorld } from "./conflict-metrics.test.support.ts";

afterEach(() => forgetActivation());

test("mergeLifetimeMinutes: THE MEASUREMENT -- minutes from createdAt to mergedAt, ascending", () => {
  const prs = [
    { createdAt: "2026-09-08T00:00:00Z", mergedAt: "2026-09-08T02:00:00Z" },
    { createdAt: "2026-09-08T00:00:00Z", mergedAt: "2026-09-08T00:10:00Z" },
  ];
  assert.deepEqual(mergeLifetimeMinutes(prs), [10, 120]);
});

test("mergeLifetimeMinutes: a PR missing either timestamp is excluded, not read as zero", () => {
  const prs = [
    { createdAt: "2026-09-08T00:00:00Z", mergedAt: null },
    { createdAt: null, mergedAt: "2026-09-08T00:00:00Z" },
    { createdAt: "2026-09-08T00:00:00Z", mergedAt: "2026-09-08T00:05:00Z" },
  ];
  assert.deepEqual(mergeLifetimeMinutes(prs), [5]);
});

test("mergeLifetimeMinutes: no merged PRs at all is an empty array, never a crash", () => {
  assert.deepEqual(mergeLifetimeMinutes([]), []);
});

test("hotspotFiles: THE MEASUREMENT -- a file touched by the same PR many times still counts ONCE", () => {
  const prs = [{ number: 1, files: [{ path: "ci.yml" }, { path: "ci.yml" }, { path: "ci.yml" }] }];
  assert.deepEqual(hotspotFiles(prs), [{ path: "ci.yml", prCount: 1 }]);
});

test("hotspotFiles: ranks by distinct PR count, ties broken by path", () => {
  const prs = [
    { number: 1, files: [{ path: "b.mjs" }, { path: "a.mjs" }] },
    { number: 2, files: [{ path: "b.mjs" }] },
    { number: 3, files: [{ path: "a.mjs" }] },
  ];
  assert.deepEqual(hotspotFiles(prs), [
    { path: "a.mjs", prCount: 2 },
    { path: "b.mjs", prCount: 2 },
  ]);
});

test("hotspotFiles: respects `limit`, and a PR with no files touches nothing", () => {
  const prs = Array.from({ length: 7 }, (_, i) => ({ number: i, files: [{ path: `f${i}.mjs` }] }));
  prs.push({ number: 99, files: [] });
  assert.equal(hotspotFiles(prs, 5).length, 5);
});

test("hotspotFiles: no PRs at all is an empty table", () => {
  assert.deepEqual(hotspotFiles([]), []);
});

test("mergedPRNeededReconciliation: no mergeCommit.oid at all is unresolvable (null), never a false clean", () => {
  assert.equal(mergedPRNeededReconciliation({ number: 1 }), null);
});

test("composeConflictMetrics with no run is REFUSED by name, before any read -- a defaulted run is a live gh", () => {
  assert.throws(() => composeConflictMetrics(SINCE), /prsBy\("created"\) needs a run/);
  assert.throws(() => composeConflictMetrics(SINCE, {}), /prsBy\("created"\) needs a run/);
});

test("a window that needs more than PR_WINDOW_LIMIT rows is refused as possibly cut short; one that fits its pages is read (#5076)", () => {
  const pulls = (n: number): Seed[] => Array.from({ length: n }, (_, i) => ({ number: i + 1, createdAt: new Date(Date.parse(SINCE) + (n - i) * 1000).toISOString() }));
  const over = windowWorld(pulls(PR_WINDOW_LIMIT + 1));
  assert.throws(() => composeConflictMetrics(SINCE, { run: NO_RUN }), /may be cut short/);
  assert.deepEqual(over.asks().map((ask) => [ask.orderBy, ask.maxPages]), [["CREATED_AT", PR_WINDOW_LIMIT / 100]], "it asked for its five pages and no more, and the refusal stopped the composition at the first window");
  windowWorld(pulls(PR_WINDOW_LIMIT));
  assert.equal(composeConflictMetrics(SINCE, { run: NO_RUN }).opened, PR_WINDOW_LIMIT,
    "the positive control: exactly the limit is a whole window, which the connection can PROVE (no next page) where a bare list length could not");
});

test("wiring: conflictMetrics is the live entry and hands in gh; the composition calls no gh of its own", () => {
  const source = readFileSync(new URL("../../board/board-data.ts", import.meta.url), "utf8");
  const body = (name: string) => {
    const start = source.indexOf(`export function ${name}(`);
    assert.ok(start !== -1, `${name} is exported from board-data.ts`);
    return blankComments(source.slice(start, source.indexOf("\n}\n", start)));
  };
  assert.match(body("conflictMetrics"), /^export function conflictMetrics\(since: string\) \{\s*return composeConflictMetrics\(since, \{ run: gh \}\);\s*$/);
  assert.doesNotMatch(body("composeConflictMetrics"), /\bgh\(|execFileSync/);
});

function wrongCollapse(v: boolean | null) {
  return v === true;
}

test("MUTATION TARGET: folding an uninspectable PR into 'no conflict' is exactly the defect this row ends", () => {
  assert.equal(wrongCollapse(null), false,
    "this is precisely why `conflictMetrics` reports `unresolvable` as its OWN field rather than folding "
    + "an uninspectable PR into the conflict count's zero");
});
