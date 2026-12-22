/**
 * Split out of `src/packaging/queue-table.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: AUTO_MERGE_FIELDS, HOLD_ONLY, HOST, HOST_OK, NOW, NO_RUN, SYSCTL_MARKER, armedLine, checkRuns, codeOutsideArmedState, openPull, pathWithShoutingSysctl, plainNode, pr, queueTableSource, queuedAtFront, queuedNode, restPr, tableRow, tableWorld.
 */
// @ts-check

import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { prRow, openPRs, renderOpenPRs } from "../queue-table.ts";
import { substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { FakeRowPull } from "../plugins/fakes/code-host-rows.ts";
import { blankComments } from "../lib/blank-comments.ts";

export /** What `apiBudget` is handed as its `run`: the fake code host acts on its own state, so a read that reached it would be a read that bypassed the code host. */
const NO_RUN = (): string => {
  throw new Error("the fake code host acts on its own state: no run is made");
};

export const NOW = new Date("2026-09-09T08:00:00Z");

export /** A host with room, so tests about OTHER sections are not decided by section 5. */
const HOST_OK = { compressedMb: 2000, inactiveMb: 3000, freeMb: 180, pageouts: 1000,
  load: 2, gitProcesses: 3, worktrees: 12, topConsumers: null };

export const pr = (over = {}) => ({
  number: 1, headRefName: "pm/x", headRefOid: "a".repeat(40), mergeStateStatus: "BLOCKED",
  armed: true, updatedAt: "2026-09-09T07:55:00Z", redChecks: [], ...over,
});

export const HOST = { compressedMb: 2000, inactiveMb: 3000, freeMb: 180, pageouts: 1000,
  load: 2, gitProcesses: 3, worktrees: 12, topConsumers: null };

export /**
 * #1003: THE SECOND HALF OF THAT TEST COMPARED TWO SAMPLES OF A MOVING QUANTITY, AND SO FAILED UNDER LOAD.
 *
 * It read `assert.equal(host.load, oneMinute, "hostState reports that same number, unmediated")`, where
 * `oneMinute` came from this file's own `loadavg()` and `host.load` from `hostState()`'s — two calls, two
 * instants. On a quiet host they agree; on a busy one they do not, and a parallel `npm test` is exactly
 * when the machine is busy. **Measured on one failing run: 20.875 against 19.92.** It cost three sessions a
 * diagnosis in one evening, each on a branch that does not touch this file.
 *
 * A TOLERANCE WOULD BE THE WRONG FIX. #681's subject is a MECHANISM — `hostState` must read `os.loadavg()`
 * rather than shelling out to `sysctl`, which lives in `/usr/sbin` and returned nothing for ninety minutes
 * on a host whose real load was 15.08 against a ceiling of 12, while the table printed `load ?` beside
 * "the host is fine". Equality of two live samples was a way of showing the number came from the same
 * place; it cannot show that, and a tolerance would only make the false failure rarer while proving no
 * more. So the mechanism is asserted directly: put a `sysctl` on `PATH` that SHOUTS if anything runs it,
 * and read the load anyway.
 */
const SYSCTL_MARKER = join(tmpdir(), `a11y-1003-sysctl-ran.${process.pid}`);

export /** A `PATH` whose first entry holds a `sysctl` that records being run and fails. */
function pathWithShoutingSysctl(): string {
  const dir = tmpDir("a11y-1003-");
  writeFileSync(join(dir, "sysctl"), `#!/bin/sh
touch ${SYSCTL_MARKER}
echo "sysctl was run" >&2
exit 97
`);
  chmodSync(join(dir, "sysctl"), 0o755);
  return `${dir}:${process.env.PATH ?? ""}`;
}

export // #2245: `armed` was `Boolean(pr.auto_merge)`, and REST has no merge-queue field, so a pull request at the
// FRONT of the queue (which leaves auto-merge on entry) printed UNARMED. These pin the answer, and WHICH
// CALLS are made -- a fixture-only fix leaves the payload without the queue key.
const restPr = (over = {}) => ({ number: 2239, head: { ref: "agent/x-2239", sha: "b".repeat(40) },
  updated_at: "2026-09-23T21:03:00Z", auto_merge: null, draft: false, labels: [], ...over });

export /** The observed shape (#2239 at 2026-09-23T21:03:26Z): REST `auto_merge: null`, GraphQL says position 1. */
const queuedNode = { number: 2239, autoMergeRequest: null,
  mergeQueueEntry: { state: "AWAITING_CHECKS", position: 1 } };

export const plainNode = (number: number, over = {}) => ({ number, autoMergeRequest: null, mergeQueueEntry: null, ...over });

export const armedLine = (rows: unknown[]) => renderOpenPRs(rows.map((r) => prRow(r as never, 0, NOW))).lines[0];

export /** The observed shape (#2239 at 2026-09-23T21:03:26Z): the pull request's auto-merge is off, and the queue says position 1. */
const queuedAtFront = (pull: FakeRowPull) => ({ state: "AWAITING_CHECKS", enqueuedAt: "2026-09-23T21:03:26Z", position: 1, headSha: pull.headRefOid ?? null, pull: pull.number, pullId: `PR_${pull.number}` });

export /** The check runs of a head the code host reads: REST check runs, `conclusion` LOWER-CASE. */
const checkRuns = (...runs: [string, string][]) =>
  runs.map(([name, conclusion], id) => ({ id, name, status: "completed", conclusion, completedAt: "2026-10-02T08:00:00Z" }));

export /** `openPRs` over one PR carrying `labels` whose head has `runs`, returning its row at `behind` commits behind. */
function tableRow(labels: string[], runs: [string, string][], behind = 5) {
  const world = tableWorld();
  openPull(world, { labels, checkRuns: checkRuns(...runs) });
  return prRow(openPRs()![0], behind, NOW);
}

export /**
 * THE FAKE CODE HOST, INSTALLED (A11-160, step 9): the table reads GitHub through the code host's named operations, so a test seeds the world (open pull requests, the merge queue, a head's check runs, the
 * budget) and installs it. The argument lists those reads send, and the way the plugin reads GitHub's answers, are `plugins/github/rows/queue-rows.test.ts`'s.
 */
function tableWorld() {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  return host.rowsWorld;
}

export /** An open pull request in the world, as the listing carries it: #2239 on `agent/x-2239`, not armed, with nothing running. */
function openPull(world: ReturnType<typeof tableWorld>, over: Partial<FakeRowPull> = {}): FakeRowPull {
  const pull: FakeRowPull = { number: 2239, body: "", headRefName: "agent/x-2239", labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-09-23T21:03:00Z", updatedAt: "2026-09-23T21:03:00Z",
    comments: [], headRefOid: "b".repeat(40), ...over };
  world.pulls.set(pull.number, pull);
  return pull;
}

export const HOLD_ONLY: [string, string][] = [["deliberateRefusals", "failure"], ["gate", "failure"], ["check", "success"]];

export // #2245, reviewer-2's blocker at 6a19cbf3: the row's source-shape command matched the SPELLING
// `armed = Boolean(pr.auto_merge)`, so `rawArmed = Boolean(pr.auto_merge)` beside the shared import
// restored the defect and still exited 0. This scan reads no variable name: the three spellings of the
// auto-merge/queue fields may appear in CODE only inside `armedState` and the GraphQL query constant.
const AUTO_MERGE_FIELDS = /auto_merge|autoMergeRequest|mergeQueueEntry/;

export /** The code of `source` with comments, `armedState`'s body and `QUEUE_QUERY`'s string removed. */
function codeOutsideArmedState(source: string): string {
  const uncommented = blankComments(source);
  const start = uncommented.indexOf("export function armedState(");
  assert.ok(start >= 0, "armedState is in the script");
  const end = uncommented.indexOf("\n}\n", start);
  assert.ok(end > start, "armedState's body ends");
  // A TYPE ANNOTATION names the fields without reading them: `queueEntries`' return type is a shape, not a derivation.
  return (uncommented.slice(0, start) + uncommented.slice(end))
    .replace(/export const QUEUE_QUERY =[\s\S]*?;\n/, "")
    .replace(/(export function queueEntries\([^\n]*\)): Map<[^\n]*> \| null \{/, "$1 {");
}

export const queueTableSource = () => readFileSync(new URL("../queue-table.ts", import.meta.url), "utf8");
