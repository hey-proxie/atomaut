// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- importing `work-gate.ts` reaches `defaultRun`, and this file never lets it run: the tick is handed a fake `run` and a fake `release`, and the one test that runs the real release puts a fake `gh` first on its PATH.
/**
 * `declaredRepositoryKeys()` reads the keyed repositories from `ATOMAUT_HOST`, as the row's Acceptance sets it; a host that declares no `agent-org` key makes every keyed case below red for a reason that has nothing to do with the gate.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { WAIT_MARKER } from "../../holds/wait-condition.ts";
import { decide } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { withPrOwners } from "../../work-gate/pr-owners.ts";
import { waitTickFacts, orgHealthNow } from "../../work-gate/org-health.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import type {
  Issue, KeyedPrOptions, NegativeControl, OrderWithSubject, Release, TickFlags, TickOrder, TickPullRequests,
} from "./gate-lifts-keyed-hold-at-labelling.types.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";

/** A tick reads the host's processes: where the program `file` is `ps`, it lists none. */
const standIn: StandIn = ({ file }) => (file === "ps" ? { stdout: "" } : undefined);
after(standInForFile(standIn));

const MINUTE_MS = 60_000;
const NOW = Date.parse("2026-10-08T18:00:00Z");
const MERGED_AT = NOW - 40 * MINUTE_MS;
const ISO = (ms: number) => new Date(ms).toISOString();

const KEY = "agent-org";
const REPO = "a11ign/agent-org";
const BLOCKER = 400;
const HELD = 401;

/**
 * The hold comment `pr-hold.ts` writes.
 *
 * @param at when the comment was posted, in milliseconds
 * @param lines the `Waiting-for:` lines it declares
 */
const marker = (at: number, lines: string[]) => ({ author: { login: "a11ign-ai-workers" }, createdAt: ISO(at), body: `${WAIT_MARKER}\nHeld by \`worker-4175\`.\n${lines.map((line) => `Waiting-for: ${line}`).join("\n")}` });

/**
 * A pull request of the keyed repository, as `tagged` (work-gate.ts) leaves it: `repoKey` and `repo` on the raw item.
 *
 * @param labels the label names the pull request carries
 * @param waits the `Waiting-for:` lines of its hold comment
 * @param options the hold's time and the fields merged over the raw item
 * @param options.heldAt when the hold comment is posted, in milliseconds
 * @param options.extra fields that replace the defaults of the raw item
 */
function keyedPr(labels: string[], waits: string[], { heldAt, extra = {} }: KeyedPrOptions) {
  return { number: HELD, repoKey: KEY, repo: REPO, labels: labels.map((name) => ({ name })), body: "", comments: [marker(heldAt, waits)], updatedAt: ISO(heldAt), ...extra };
}

const MERGED: Issue = { state: "closed", merged_at: ISO(MERGED_AT), closed_at: ISO(MERGED_AT) };
const OPENED: Issue = { state: "open", merged_at: null, closed_at: null };

/**
 * One tick of `orgHealthNow`, with `release` recording what it was asked to release and answering `ok`. `keyed` is the declared repositories' open pull requests, which the gate hands
 * over as `keyedPrsRead` and never inside `prsRead`, the first repository's own list (work-gate.ts `pullRequestsOfOthers`).
 *
 * @param options the open pull requests the tick reads
 * @param options.prs the first repository's pull requests
 * @param options.keyed the declared repositories' open pull requests
 * @param issues the issues `gh` answers for, keyed by `<owner>/<repo>/issues/<n>`
 * @param flags how the fake release answers
 * @param flags.ok whether `release` reports success
 */
function tick({ prs = [], keyed = [] }: TickPullRequests, issues: Record<string, Issue>, { ok = true }: TickFlags = {}) {
  const asked: Release[] = [];
  const { run, reads } = fakeRun(issues);
  const rows = [{ number: 11, labels: [{ name: "in-progress" }, { name: "session:worker-11" }] }];
  const owned = withPrOwners(prs as never, rows as never, { stampOf: () => null });
  const decideArguments = { prs: owned, required: [], readyRows: [], prFiles: new Map(), rowBranches: [], openRows: [], primaryDrift: null, claimRefusals: [] };
  const decided = decide({ prs: owned, readyRows: [], openRows: rows } as never);
  const orders = orgHealthNow({ prsRead: prs, keyedPrsRead: keyed, readyRead: [], openRowsRead: [], decideArgs: decideArguments, decided } as never,
    { now: NOW, lastMergedAt: () => NOW - MINUTE_MS, log: () => {}, readCaptures: (() => undefined) as never,
      readWaits: ((commandArguments: never) => waitTickFacts({ ...(commandArguments as Parameters<typeof waitTickFacts>[0]), run })) as never,
      release: ((number: number, session: string, repositoryKey?: string) => { asked.push({ number, session, repoKey: repositoryKey }); return ok; }) as never,
      teamAccess: () => undefined });
  return { asked, reads, orders: orders as TickOrder[] };
}

/**
 * A `gh` that answers `repos/<owner>/<repo>/issues/<n>` and refuses anything else, as an unreadable reference.
 *
 * @param issues the issues it answers for, keyed by `<owner>/<repo>/issues/<n>`
 */
function fakeRun(issues: Record<string, Issue>) {
  const reads: string[] = [];
  const run = (commandArguments: string[]) => {
    reads.push(commandArguments[1]);
    const issue = issues[String(commandArguments[1]).replace(/^repos\//, "")];
    if (!issue) throw new Error(`refused: ${commandArguments[1]}`);
    return JSON.stringify({ ...issue, updated_at: ISO(MERGED_AT), labels: [] });
  };
  return { run, reads };
}

const staleOrders = <T extends OrderWithSubject>(orders: T[]) => orders.filter((o) => o.subject.startsWith("stale-wait"));
const FULL = `${REPO}#${BLOCKER}`;
const LIFTED: Release[] = [{ number: HELD, session: "worker-4175", repoKey: KEY }];

test("the host declares the key the cases use (positive control for every keyed case below)", () => {
  assert.ok(homeProjectDeclaration().code.some((entry) => entry.key === KEY), `the host's declaration has no \`${KEY}\` code key; the Acceptance sets ATOMAUT_HOST`);
});

test("THE INCIDENT: a keyed PR labelled AFTER its blocker merged is lifted by the next tick, with its key", () => {
  const holdAfterMerge = keyedPr(["hold:worker-4175"], [`merged ${FULL}`], { heldAt: MERGED_AT + 17_000 });
  const { asked, orders } = tick({ keyed: [holdAfterMerge] }, { [`${REPO}/issues/${BLOCKER}`]: MERGED });
  assert.deepEqual(asked, LIFTED);
  assert.deepEqual(staleOrders(orders), [], "and no order wakes the setter to do it again");
  assert.deepEqual(staleOrders(tick({ keyed: [{ ...holdAfterMerge, labels: [] }] }, { [`${REPO}/issues/${BLOCKER}`]: MERGED }).orders), [], "nor does the next tick, when the label is gone");
});

test("POSITIVE CONTROL: a keyed PR labelled BEFORE the blocker merged is lifted once it merges (the shape the existing test holds)", () => {
  const holdBeforeMerge = keyedPr(["hold:worker-4175"], [`merged ${FULL}`], { heldAt: MERGED_AT - 30 * MINUTE_MS });
  assert.deepEqual(tick({ keyed: [holdBeforeMerge] }, { [`${REPO}/issues/${BLOCKER}`]: MERGED }).asked, LIFTED);
});

test("the bare spelling on a keyed PR names the PR's own repository, and is lifted the same way", () => {
  const bare = keyedPr(["hold:worker-4175"], [`merged #${BLOCKER}`], { heldAt: MERGED_AT + 17_000 });
  assert.deepEqual(tick({ keyed: [bare] }, { [`${REPO}/issues/${BLOCKER}`]: MERGED }).asked, LIFTED);
});

const NEGATIVES: NegativeControl[] = [
  { name: "the blocker is still open", pr: keyedPr(["hold:worker-4175"], [`merged ${FULL}`], { heldAt: MERGED_AT }), issues: { [`${REPO}/issues/${BLOCKER}`]: OPENED } },
  { name: "the PR also carries an `answer:*` label", pr: keyedPr(["hold:worker-4175", "answer:ceo"], [`merged ${FULL}`], { heldAt: MERGED_AT }), issues: { [`${REPO}/issues/${BLOCKER}`]: MERGED } },
  { name: "the PR's repository is one the project does NOT declare", pr: keyedPr(["hold:worker-4175"], [`merged other/repo#${BLOCKER}`], { heldAt: MERGED_AT, extra: { repoKey: "other", repo: "other/repo" } }),
    issues: { [`other/repo/issues/${BLOCKER}`]: MERGED } },
  { name: "the wait names a first-repository `#n` that is merged while the keyed one is open (the wrong-repository read)", pr: keyedPr(["hold:worker-4175"], [`merged a11ign/a11ign#${BLOCKER}`], { heldAt: MERGED_AT }),
    issues: { [`a11ign/a11ign/issues/${BLOCKER}`]: OPENED, [`${REPO}/issues/${BLOCKER}`]: MERGED } },
  { name: "the bare `#n` is merged in the FIRST repository and open in the PR's own", pr: keyedPr(["hold:worker-4175"], [`merged #${BLOCKER}`], { heldAt: MERGED_AT }),
    issues: { [`a11ign/a11ign/issues/${BLOCKER}`]: MERGED, [`${REPO}/issues/${BLOCKER}`]: OPENED } },
];

for (const { name, pr, issues } of NEGATIVES) {
  test(`NEGATIVE CONTROL, no lift: ${name}`, () => {
    assert.deepEqual(tick({ keyed: [pr] }, issues).asked, []);
  });
}

test("the lift calls `release` with the item's `repoKey`, and a first-repository PR of the same number is released without one", () => {
  const first = { number: HELD, labels: [{ name: "hold:worker-9" }], body: "", comments: [marker(MERGED_AT + 17_000, [`merged #${BLOCKER}`])], updatedAt: ISO(MERGED_AT) };
  const keyed = keyedPr(["hold:worker-4175"], [`merged ${FULL}`], { heldAt: MERGED_AT + 17_000 });
  const { asked } = tick({ prs: [first], keyed: [keyed] }, { "a11ign/a11ign/issues/400": MERGED, [`${REPO}/issues/${BLOCKER}`]: MERGED });
  assert.deepEqual(asked.toSorted((a, b) => a.session.localeCompare(b.session)), [{ number: HELD, session: "worker-4175", repoKey: KEY }, { number: HELD, session: "worker-9", repoKey: undefined }]);
});

test("a keyed lift that FAILS falls back to the order, so a silent skip cannot recur", () => {
  const holdAfterMerge = keyedPr(["hold:worker-4175"], [`merged ${FULL}`], { heldAt: MERGED_AT + 17_000 });
  const { asked, orders } = tick({ keyed: [holdAfterMerge] }, { [`${REPO}/issues/${BLOCKER}`]: MERGED }, { ok: false });
  assert.deepEqual(asked, LIFTED, "it was attempted");
  assert.deepEqual(staleOrders(orders).filter((o) => o.subject === `stale-wait-${KEY}#${HELD}`).map((o) => o.session), ["worker-4175"], "and the setter is still ordered");
});

test("THE CALL SITE: the gate hands `orgHealthNow` the declared repositories' pull requests as `keyedPrsRead`, not merged into the first repository's `prsRead`", () => {
  const gate = workGateSource();
  assert.match(gate, /orgHealthTogether\(\{ prsRead: prs, keyedPrsRead: pullRequestsOfOthers\(otherScopes\),/,"a call that omits it never reads a keyed hold: that is #4189");
  const health = workGateSource();
  assert.match(health, /seams\.readWaits\(\{ prsRead: tick\.prsRead === null \? null : \[\.\.\.tick\.prsRead, \.\.\.keyedPrsRead\], openRowsRead: tick\.openRowsRead, now: seams\.now \}\)/, "and only the wait read sees them");
});
