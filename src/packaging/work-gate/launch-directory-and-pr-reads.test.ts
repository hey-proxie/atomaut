// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** The directory the ready-row order launches in, and the reads that feed the gate's pull-request list: its fields, its pages and its refusals. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { comparablePrFiles } from "../../work-gate/vocabulary.ts";
import { readPrs, OPEN_PRS_FIRST_PAGE, OPEN_PRS_LIMIT, GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { blockersFromRows } from "../../work-gate/causes/rows-claims.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { primaryLaunchRefusal, launchCheckoutOf } from "../../board/board-snapshot-scope.ts";
import { addressed } from "../../wake/fyi-queue.ts";
import { decide } from "./gate-builders-fixture.ts";
import type { OrderedCause, OrderPrompt } from "./index.types.ts";
import type { CausedOrderPrompt, PrWithCloses } from "./launch-directory-and-pr-reads.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/** The order must not name the primary checkout, and it must name some other directory: an order that names nothing sends the engineer to ask a human. */
const HOST_REPOS = "/home/agent/repos";

const HOST_PRIMARY = `${HOST_REPOS}/a11y-witness`;

/**
 * The host as `launchGate` reads it: the primary's `.git` is a DIRECTORY, and any other checkout under the
 * repos directory is a linked worktree whose `.git` is a FILE. Every direct child counts as a checkout so a
 * named directory the fixture had never heard of is judged, not waved through as "outside any checkout"
 * (`launchCheckoutOf` returns null there and `primaryLaunchRefusal` then says nothing).
 */
const HOST_FS = {
  exists: (path: string) => /^\/home\/agent\/repos\/[^/]+\/\.git$/.test(path),
  isDirectory: (path: string) => path === `${HOST_PRIMARY}/.git`,
  read: () => "",
};

const claimOrderPrompt = () => {
  const orders = decide({ prs: [], readyRows: [{ number: 9001, title: "t", labels: [] }] }) as
    CausedOrderPrompt[];
  return (orders.find((o) => o.cause === "ready-row-unclaimed") as OrderPrompt).prompt;
};

/**
 * THE ORDER AS THE ENGINEER READS IT (#2405): the gate leaves the launch directory to `wake.ts`, which knows who
 * took the order, so the sentence #2237 pins is asserted on what `addressed` delivers to a standing session whose
 * `role-<you>` worktree exists. `work-gate-engineer-order-paths.test.ts` pins the branch where it does not.
 */
const deliveredClaimOrder = () => addressed({ session: "engineers", prompt: claimOrderPrompt() }, "worker-tooling",
  { exists: () => true });

/**
 * THE LAUNCH DIRECTORY THE ORDER NAMES: the first absolute path in it, the order as `addressed` delivers it. "First" is a convention this test imposes -- an order that names the
 * primary at all, even to forbid it, must name its own directory BEFORE it -- and it is what lets a reworded
 * order that instructs the primary go red here without this file pinning a spelling of the wrong sentence.
 * @param prompt the order as the engineer reads it
 */
const namedLaunchDirectory = (prompt: string) =>
  /\/home\/agent\/repos\/[^\s`),;]+/.exec(prompt)?.[0] ?? null;

test("#2237 DONE-WHEN 1: the ready-row order does not instruct the launch `launchGate` refuses", () => {
  assert.doesNotMatch(deliveredClaimOrder(), /from the primary checkout/i,
    "row-claim, pr-open and row-file all refuse a launch from the primary checkout (#1352)");
});

test("#2237 DONE-WHEN 2+3: it names a launch directory, and `launchGate` accepts the one it names", () => {
  const directory = namedLaunchDirectory(deliveredClaimOrder());
  assert.ok(directory !== null, "the order must say where to run the command, or the engineer stops and asks");
  assert.ok(launchCheckoutOf(directory, HOST_FS) !== null, `${directory} must be a checkout, else the refusal below is vacuous`);
  assert.equal(primaryLaunchRefusal("row-claim", { cwd: directory, fs: HOST_FS }), null,
    `the order sends the engineer to ${directory}, and launchGate refuses it`);
});

test("#2237: POSITIVE CONTROL -- the same decider DOES refuse the primary, so the acceptance above can go red", () => {
  const refusal = primaryLaunchRefusal("row-claim", { cwd: HOST_PRIMARY, fs: HOST_FS });
  assert.match(refusal ?? "", /^row-claim: REFUSED -- launched from \/home\/agent\/repos\/a11y-witness, which is not a linked worktree/);
  assert.equal(primaryLaunchRefusal("row-claim", { cwd: `${HOST_REPOS}/role-worker-tooling`, fs: HOST_FS }), null);
});

test("#2237 DONE-WHEN 4: both flags stay named -- row-claim refuses when given only one", () => {
  const prompt = claimOrderPrompt();
  assert.match(prompt, /--branch=agent\/<slug>-9001/);
  assert.match(prompt, /--worktree=\.\.\/wt-9001/);
});

test("comparablePrFiles reads gh's own shape: a file list is objects carrying a path", () => {
  assert.deepEqual(comparablePrFiles([{ number: 9, changedFiles: 2,
    files: [{ path: "a.ts" }, { path: "b.ts" }] }]),
  [{ number: 9, changedFiles: 2, files: ["a.ts", "b.ts"], closes: [], held: false }]);
});

test("#2101 comparablePrFiles reads the declaration off the body gh already returns, never a second call", () => {
  assert.deepEqual(comparablePrFiles([
    { number: 2077, changedFiles: 1, files: [{ path: "a.ts" }], body: "Closes #2076\n\nsome prose" },
    { number: 2084, changedFiles: 1, files: [{ path: "a.ts" }], body: "Closes: none -- a trunk revert" },
    { number: 2085, changedFiles: 1, files: [{ path: "a.ts" }], body: "See #2076 for context." },
  ]).map((p: PrWithCloses) => [p.number, p.closes]),
  [[2077, [2076]], [2084, []], [2085, []]],
  "an opt-out and a bare mention declare NO row, so neither can exclude one");
});

/** `gh`'s answer for an open list of `n` pull requests; only what `readPrs` looks at (`files` and `changedFiles`) is present. */
const openList = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ number: i + 1, files: [], changedFiles: 0 })));

const limitOf = (commandArguments: string[]) => Number(commandArguments[commandArguments.indexOf("--limit") + 1]);

test("#3674 an open list with room left in its first page is ONE call, at the narrow limit", () => {
  for (const openCount of [0, 1, OPEN_PRS_FIRST_PAGE - 1]) assertOpenListIsOneCall(openCount);
});

function assertOpenListIsOneCall(openCount: number) {
  const calls: string[][] = [];
  const prs = readPrs({ run: (commandArguments: string[]) => {
    calls.push(commandArguments);
    return openList(openCount);
  } });
  assert.equal(calls.length, 1, `${openCount} open: the first page was not full, so it is the whole list and nothing is asked twice`);
  assert.equal(limitOf(calls[0]), OPEN_PRS_FIRST_PAGE);
  assert.equal(prs?.length, openCount);
}

test("#3674 a FULL first page is asked again at the limit, so no pull request falls out of the list silently", () => {
  const calls: string[][] = [];
  const prs = readPrs({ run: (commandArguments: string[]) => {
    calls.push(commandArguments);
    return openList(limitOf(commandArguments) === OPEN_PRS_LIMIT ? 35 : OPEN_PRS_FIRST_PAGE);
  } });
  assert.deepEqual(calls.map(limitOf), [OPEN_PRS_FIRST_PAGE, OPEN_PRS_LIMIT]);
  assert.equal(prs?.length, 35, "the list is the wide read's, 35 pull requests, never the 20 of a page that may have been cut");
  assert.ok(calls.every((commandArguments) => commandArguments.slice(0, 4).join(" ") === "pr list --state open"), "both are the open list, nothing else");
});

test("#3674 a refused second read is null, never the first page standing in for a list that may be cut", () => {
  const prs = readPrs({ run: (commandArguments: string[]) => {
    if (limitOf(commandArguments) === OPEN_PRS_LIMIT) throw new Error("gh exited non-zero with empty stdout");
    return openList(OPEN_PRS_FIRST_PAGE);
  } });
  assert.equal(prs, null, "#1286: a list that could not be read whole is refused, and the callers keep refused apart from empty");
  assert.ok(OPEN_PRS_FIRST_PAGE < OPEN_PRS_LIMIT, "a first page as wide as the limit would make the second read the same call");
});

test("#3674 the census states the narrow open list, the widening and the per-repository `pr list` reads, and the unconditional count has not moved", () => {
  assert.equal(GH_READS.unconditional.length, 14, "the widening is conditional, so no unconditional read was added");
  assert.ok(GH_READS.unconditional[0].includes("--limit 20"), "the first unconditional read is the narrow open list");
  assert.match(GH_READS.conditionalOnFullOpenPage, /--limit 100.*first page/);
  assert.match(GH_READS.perOtherCodeRepositoryOpenList, /readLanes/);
  assert.match(GH_READS.perOtherCodeRepositoryMergedList, /readElsewherePrs/);
});

test("#2101 `body` rides on readPrs's existing field list -- another field, never another call", () => {
  const calls: string[][] = [];
  readPrs({ run: (commandArguments: string[]) => {
    calls.push(commandArguments);
    return "[]";
  } });
  assert.equal(calls.length, 1);
  assert.match(calls[0].join(" "), /changedFiles,body/);
});

const edgeRow = (n: number, ...blockers: number[]) =>
  ({ number: n, labels: [{ name: "in-progress" }], blockedBy: { nodes: blockers.map((number) => ({ number, state: "OPEN" })) } });

const raw = (labels: string[]) => [{ number: 2376, changedFiles: 1, files: [{ path: "a.ts" }],
  body: "Closes #2359", labels: labels.map((name) => ({ name })) }];

test("#2493 `held` comes off the `labels` readPrs already returns, and only a `hold:` label is a hold", () => {
  assert.equal(comparablePrFiles(raw(["hold:product-manager", "session:worker-1"]))[0].held, true);
  assert.equal(comparablePrFiles(raw(["session:worker-1", "ready"]))[0].held, false);
  assert.equal(comparablePrFiles(raw([]))[0].held, false);
  const calls: string[][] = [];
  readPrs({ run: (commandArguments: string[]) => {
    calls.push(commandArguments);
    return "[]";
  } });
  assert.match(calls[0].join(" "), /,labels,/, "the field is already on the call");
});

test("#2493 blockersFromRows answers from the open rows already read, and `null` for a row it never read", () => {
  const blockersOf = blockersFromRows([edgeRow(2359, 2399, 7), edgeRow(2360)]);
  assert.deepEqual(blockersOf(2359), [2399, 7]);
  assert.deepEqual(blockersOf(2360), [], "read, and nothing blocks it");
  assert.equal(blockersOf(9999), null, "not read: unknown, which the rule reads as not excluded");
  assert.equal(blockersFromRows(null)(2359), null);
});

test("#2084 `reviewDecision` rides on readPrs's existing field list -- another field, never another call", () => {
  const calls: string[][] = [];
  readPrs({ run: (commandArguments: string[]) => {
    calls.push(commandArguments);
    return "[]";
  } });
  assert.equal(calls.length, 1, "one call, or the field stopped being free");
  assert.match(calls[0].join(" "), /reviewDecision/,
    "`pr-review-blocked` goes silently empty without it, and an empty cause looks exactly like a healthy queue");
});

test("a row shelved on a declared blockedBy wait is named by ITS OWN reason, not a PR-overlap claim", () => {
  const waiting = { number: 1852, labels: [{ name: "ready" }],
    blockedBy: { nodes: [{ number: 1883, state: "OPEN" }, { number: 1878, state: "OPEN" }] } };
  const orders = decide({ prs: [], readyRows: [waiting],
    promotableRows: [{ number: 800, labels: [{ name: "backlog" }] }], prFiles: [] });
  const shelf = orders.find((o: OrderedCause) => o.cause === "ready-queue-empty");
  assert.ok(shelf, "the shelf is named by its own order");
  assert.match(shelf.prompt, /1 unlaned row\(s\) blocked \(#1852: blocked by #1883, #1878 -- declared on the row/);
  assert.doesNotMatch(shelf.prompt, /B4-blocked behind an open pull request/,
    "prFiles is empty -- there is no PR to overlap with, so nothing may claim one blocked it");
});
