// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.types.ts";
import { ciOperations, emptyCi } from "./checks/code-host-ci.ts";
import { emptyGate, gateOperations } from "./checks/code-host-gate.ts";
import { emptyRules, rulesOperations } from "./checks/code-host-rules.ts";
import { emptyTail, tailOperations } from "./checks/code-host-tail.ts";
import type { Operation } from "./code-host-rows.types.ts";
import { listOperations } from "./code-host-rows/list-reads.ts";
import { mergeQueueOperations } from "./code-host-rows/merge-queue.ts";
import { latestApprovals, pullOperations } from "./code-host-rows/pull-operations.ts";
import { trackerOperations } from "./code-host-rows/tracker-operations.ts";
import { unmodeledRunAnswers, unmodeledTextAnswers } from "./code-host-rows/unmodeled-answers.ts";
import type { FakeRowsWorld } from "./code-host-rows-world/index.types.ts";
import { approvedUnqueuedOperations } from "./pulls/code-host-approved-unqueued.ts";
import { mergeOperations } from "./pulls/code-host-merge.ts";
import { emptyReports, reportOperations } from "./reports/code-host-reports.ts";
import { emptyFiling, filingOperations } from "./repository/code-host-filing.ts";
import { emptyMisc, miscOperations } from "./repository/code-host-misc.ts";
import { emptyWake, wakeOperations } from "./repository/code-host-wake.ts";
import { claimOperations, emptyClaim } from "./rows/code-host-claim.ts";

export { fakeRow } from "./code-host-rows/fake-row.ts";
export type { FakeRow, FakeRowPull, FakeRowsWorld } from "./code-host-rows-world/index.types.ts";

/**
 * The fake's `rows`: the tracker and queue operations over `world`, and every operation whose answer is GitHub's own throwing by name.
 * The fake acts on its own state, so a core test seeds the world and says nothing of GitHub's own answers.
 * @param world the rows, pull requests and merge queue the operations act on
 */
export function createFakeRows(world: FakeRowsWorld = emptyRowsWorld()): CodeHostRows {
  const rows: CodeHostRows = {
    ...fixedAnswers(),
    ...recordOperations(world),
    ...workOperations(world),
    latestApprovals,
    ...unmodeledRunAnswers(),
    ...unmodeledTextAnswers(),
    ...approvedUnqueuedOperations(world),
  };
  return Object.fromEntries(Object.entries(rows).map(([name, member]) => [name, typeof member === "function" ? refusable(world, name, member) : member])) as unknown as CodeHostRows;
}

function fixedAnswers(): Pick<CodeHostRows, "acts" | "tracker" | "sincePageSize" | "projectItemsPage" | "openItemsQuery" | "corePoolProbe"> {
  return {
    acts: "on-its-own-state",
    tracker: "github",
    sincePageSize: 100,
    projectItemsPage: 100,
    openItemsQuery: "fake open items",
    corePoolProbe: ["fake", "pool"],
  };
}

function recordOperations(world: FakeRowsWorld) {
  return {
    ...trackerOperations(world),
    ...listOperations(world),
    ...pullOperations(world),
    ...mergeQueueOperations(world),
    ...mergeOperations(world),
    ...ciOperations(world),
    ...gateOperations(world),
  };
}

function workOperations(world: FakeRowsWorld) {
  return {
    ...wakeOperations(world),
    ...claimOperations(world),
    ...filingOperations(world),
    ...rulesOperations(world),
    ...miscOperations(world),
    ...reportOperations(world),
    ...tailOperations(world),
  };
}

/**
 * An operation that throws the error the world names for it, if any, and otherwise does what it does.
 * @param world the world whose failures are checked
 * @param name the operation's name in the world's failures
 * @param operation the operation to call when nothing is refused
 */
function refusable<Given extends unknown[], Answer>(world: FakeRowsWorld, name: string, operation: Operation<Given, Answer>): Operation<Given, Answer> {
  return (...arguments_) => {
    const failure = world.failures.get(name);
    if (failure !== undefined) throw failure;
    return operation(...arguments_);
  };
}

export function emptyRowsWorld(repository: string = "fake/tracker"): FakeRowsWorld {
  const world: FakeRowsWorld = { repo: repository, rows: new Map(), pulls: new Map(), queue: { entries: [], runs: new Map(), dequeueRefusal: null, dequeued: [], onDequeue: null }, labelsCreated: [], calls: [], budget: null, failures: new Map(), foreignRows: new Map(), trunkRuns: [], ci: emptyCi(), requiredContexts: [], mainTip: null, pool: null, compare: new Map(), deletedBranches: [], jumpRefusal: null, gate: emptyGate(), wake: emptyWake(), claim: emptyClaim(), filing: emptyFiling(), rules: emptyRules(), misc: emptyMisc(), reports: emptyReports(), tail: emptyTail(), nextNumber: 1, nextCommentId: 1,
    takeNumber: () => world.nextNumber++,
    takeCommentId: () => world.nextCommentId++,
    queueAtFront(entry) {
      const { entries } = world.queue;
      if (Error.isError(entries)) throw entries;
      world.queue.entries = [entry, ...entries.map((queued) => ({ ...queued, position: queued.position + 1 }))];
    },
    now: Date.now };
  return world;
}
