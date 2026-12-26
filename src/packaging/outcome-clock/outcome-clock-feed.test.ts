// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- one case runs the gate as a process with a stub `gh` on PATH under a scratch HOME, the rest hand the reads a stand-in `gh`; nothing here reaches the real one
/**
 * The host file is set first and the tool imported after it; org-health.test.ts explains the recorded project this runs against.
 * ONE CASE RUNS THE GATE AS A PROCESS, so the wiring from its claimed-rows read to its order is run on the real thing. The others call the same three steps in this process.
 */
import { test, after } from "node:test";
import { mkdtempSync, rmSync, writeFileSync, chmodSync, cpSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { connectionOf } from "../row-state/rows-by-label-fixtures.ts";
import type { OrgHealthOrder } from "../index.types.ts";
import type { GateRun, GateStubReads, Row, TickReads } from "./outcome-clock-feed.types.ts";
import type { FakeRow } from "../row-state/rows-by-label-fixtures.types.ts";
import assert from "node:assert/strict";

const PROJECT_SCRATCH = mkdtempSync(join(tmpdir(), "outcome-clock-feed-project-"));
after(() => rmSync(PROJECT_SCRATCH, { recursive: true, force: true }));
const PROJECT = join(PROJECT_SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(PROJECT_SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: PROJECT_SCRATCH, binDir: join(PROJECT_SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(PROJECT_SCRATCH, "workers"), leads: join(PROJECT_SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
execFileSync("git", ["init", "--quiet"], { cwd: PROJECT, env: sandboxGitEnvironment() });
process.chdir(PROJECT);

const { SIGNALS } = await import("../../org-health/thresholds.ts");
const { claimRecordComment } = await import("../../row-claim.ts");
const { readOpenRowFollowUps } = await import("../../work-gate/row-follow-up-reads.ts");
const { claimedCommentsForClock } = await import("../../work-gate/reads.ts");
const { orgHealthNow } = await import("../../work-gate/org-health.ts");

const GATE_ENTRY = fileURLToPath(new URL("../../work-gate.ts", import.meta.url));
const STUB_MODE = 0o755;
const MINUTE_MS = 60_000;
/** The bound is written out as 135 minutes, never as OVERDUE_ROW_MINUTES, for the reason outcome-clock.test.ts gives. This fixture sits two minutes past it, so a gate that takes a few seconds to run cannot move it across. */
const OVER_ROW_BOUND_MS = 137 * MINUTE_MS;
/** This fixture sits two minutes under the bound, so a gate that takes a few seconds to run cannot move it across. */
const UNDER_ROW_BOUND_MS = 133 * MINUTE_MS;
const iso = (ms: number) => new Date(ms).toISOString();
const label = (...names: string[]) => names.map((name) => ({ name }));
const BOT = { login: "a11ign-ai-workers" };

/**
 * A claim record of worker-3465 as the REAL writer words it, so the reader is tested against the writer and not a copy of it.
 * @param at when the claim was made, in milliseconds since the epoch
 */
const claimComment = (at: number) => ({ body: claimRecordComment({ session: "worker-3465", branch: "agent/x-worker-3465", worktree: "../wt-worker-3465", nothing: null }),
  createdAt: iso(at), author: BOT });
/** The claimed row #3465, whose session label is worker-3465. */
const CLAIMED_ROW: Row = { number: 3465, labels: label("in-progress", "session:worker-3465") };

/**
 * Run the gate against these reads and return what it offered for the clock and what it said on stderr. The stub answers the claimed-rows read before the generic by-label case, which says "no rows" to any other label or state, and before the open-rows read.
 * @param options what the stub `gh` answers
 * @param options.prs the open pull requests
 * @param options.rows the open rows
 * @param options.claimed the claimed rows with their comments, or "refused" to make that read fail the way an exhausted API pool does
 */
function gate({ prs = [], rows = [], claimed = [] }: Partial<GateStubReads>) {
  const directory = mkdtempSync(join(tmpdir(), "outcome-clock-feed-gate-"));
  try {
    writeGateStub(directory, { prs, rows, claimed });
    return runGate(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function writeGateStub(directory: string, { prs, rows, claimed }: GateStubReads): void {
  writeFileSync(join(directory, "prs.json"), JSON.stringify(prs));
  writeFileSync(join(directory, "rows.json"), JSON.stringify(rows));
  writeFileSync(join(directory, "claimed.json"), claimed === "refused" ? "[]" : connectionOf(claimed as FakeRow[]));
  writeFileSync(join(directory, "none.json"), connectionOf([]));
  const claimedRead = `"api graphql"*'states:OPEN,labels:[$label]'*"label=in-progress"*`;
  const claimedCase = claimed === "refused" ? `  ${claimedRead}) exit 1 ;;\n` : `  ${claimedRead}) cat "${directory}/claimed.json" ;;\n`;
  writeFileSync(join(directory, "gh"), `#!/bin/sh\ncase "$*" in\n  "pr list --state open"*) cat "${directory}/prs.json" ;;\n${claimedCase}`
    + `  "api graphql"*'labels:[$label]'*) cat "${directory}/none.json" ;;\n`
    + `  "api graphql"*'issues(states:CLOSED,first:$first,orderBy'*) printf '%s' '{"data":{"repository":{"issues":{"nodes":[]}}}}' ;;\n`
    + `  "issue list --state open --limit 500"*) cat "${directory}/rows.json" ;;\n  "pr list"*|"issue list"*) printf '%s' '[]' ;;\n  *) exit 1 ;;\nesac\n`);
  writeFileSync(join(directory, "journalctl"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(directory, "gh"), STUB_MODE);
  chmodSync(join(directory, "journalctl"), STUB_MODE);
}

function runGate(directory: string): GateRun {
  const ran = spawnSync(process.execPath, [GATE_ENTRY], { encoding: "utf8", env: { ...process.env, A11IGN_ORG_HEALTH_SUPPRESSION: "off", HOME: directory, PATH: `${directory}:${process.env.PATH ?? ""}` } });
  const orders = ran.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line) as OrgHealthOrder);
  return { clock: overdueOf(orders), stderr: ran.stderr };
}

/**
 * The gate's steps from its claimed-rows read to its overdue orders, in this process: the follow-up reads, what the clock is handed of them, and org-health.
 * @param options what `gh` answers
 * @param options.rows the open rows
 * @param options.claimed the claimed rows with their comments, or "refused"
 */
function tick({ rows, claimed = [] }: TickReads) {
  const said: string[] = [];
  const asked: string[] = [];
  const run = (commandArguments: string[]) => { asked.push(commandArguments.join(" ")); return answerAsGh(commandArguments, claimed); };
  const claimedComments = claimedCommentsForClock(rows, readOpenRowFollowUps(rows, { run }).claimedComments);
  const decideArguments = { prs: [], required: [], readyRows: [], prFiles: new Map(), rowBranches: [], openRows: [], primaryDrift: null, claimRefusals: [] };
  const orders = orgHealthNow({ prsRead: [], readyRead: [], openRowsRead: rows, claimedComments, decideArgs: decideArguments, decided: [] } as never, quietSeams(said)) as OrgHealthOrder[];
  return { clock: overdueOf(orders), stderr: said.join(""), asked };
}

/**
 * What the stub `gh` of {@link writeGateStub} answers to the follow-up reads, without a process.
 * @param commandArguments the arguments `gh` is given
 * @param claimed the claimed rows with their comments, or "refused"
 */
function answerAsGh(commandArguments: string[], claimed: Record<string, unknown>[] | "refused"): string {
  const asked = commandArguments.join(" ");
  if (asked.includes("states:OPEN,labels:[$label]") && asked.includes("label=in-progress")) return claimedAnswer(claimed);
  if (asked.includes("labels:[$label]")) return connectionOf([]);
  throw new Error(`the stand-in gh does not answer ${asked}`);
}

function claimedAnswer(claimed: Record<string, unknown>[] | "refused"): string {
  if (claimed === "refused") throw new Error("HTTP 403: API rate limit exceeded");
  return connectionOf(claimed as FakeRow[]);
}

/**
 * Every other read of the tick answered with nothing, so only the clock speaks.
 * @param said what the tick logs, collected
 */
const quietSeams = (said: string[]) => ({ now: Date.now(), lastMergedAt: () => Date.now() - 60 * MINUTE_MS, log: (line: string) => void said.push(line), readCaptures: (() => undefined) as never,
  readWaits: (() => null) as never, release: (() => false) as never, readHolderAgents: (() => null) as never });

const overdueOf = (orders: OrgHealthOrder[]): OrgHealthOrder[] => orders.filter((o) => o.cause === "org-health" && o.subject === SIGNALS.OVERDUE);

const UNREAD = /org-health: overdue UNKNOWN -- the claimed rows' comments could not be read/;

test("(1) A CLAIMED ROW PAST THE BOUND IS NAMED by the gate's own tick, its claim comment carried in `claimedComments`, the claimant commenting all the while", () => {
  const now = Date.now();
  const { clock, stderr } = tick({ rows: [CLAIMED_ROW],
    claimed: [{ number: 3465, comments: [claimComment(now - OVER_ROW_BOUND_MS), { body: "still on it", createdAt: iso(now - MINUTE_MS), author: BOT }] }] });
  assert.equal(clock.length, 1, stderr);
  assert.equal(clock[0].session, "ceo");
  assert.match(clock[0].prompt, /#3465 \(row, claimed, open 2\.3 h, owner worker-3465\)/);
  assert.match(clock[0].discriminator, /^overdue@row#3465:claimed$/);
});

test("(2) THE SAME ROW JUST UNDER THE BOUND IS NOT NAMED, and the read that said so was not a refusal (the control: (1) is the same row two minutes older)", () => {
  const now = Date.now();
  const { clock, stderr } = tick({ rows: [CLAIMED_ROW], claimed: [{ number: 3465, comments: [claimComment(now - UNDER_ROW_BOUND_MS)] }] });
  assert.deepEqual(clock, []);
  assert.doesNotMatch(stderr, UNREAD, "a row that is young is clear, not unknown");
});

test("(3) A REFUSED READ OF THE CLAIMED ROWS' COMMENTS IS REPORTED AS UNREAD, never as nothing overdue and never as a trip", () => {
  const { clock, stderr } = tick({ rows: [CLAIMED_ROW], claimed: "refused" });
  assert.deepEqual(clock, [], "nothing can be named from a read that did not happen");
  assert.match(stderr, UNREAD, "the clock says it did not look, which is what keeps the refusal from reading as 'nothing overdue'");
});

test("NO ROW IS CLAIMED: the claimed rows' comments are not asked for, and that is NOT reported as unread (null for 'not asked' is not null for 'refused')", () => {
  const { clock, stderr, asked } = tick({ rows: [{ number: 7, labels: label("ready") }] });
  assert.deepEqual(clock, []);
  assert.doesNotMatch(stderr, UNREAD);
  assert.equal(asked.some((call) => call.includes("label=in-progress")), false);
});

test("A CLAIMED ROW IS CLOCKED WHILE A PR IS TOO: the one order names both, the PR from `pr list` and the row from the claim comment", () => {
  const now = Date.now();
  const pr = { number: 3472, isDraft: false, statusCheckRollup: [], headRefOid: "0123456789abcdef0123456789abcdef01234567", labels: [], reviews: [], comments: [],
    createdAt: iso(now - 3 * 60 * MINUTE_MS), headRefName: "agent/x-1", author: BOT };
  const { clock, stderr } = gate({ prs: [pr], rows: [CLAIMED_ROW], claimed: [{ number: 3465, comments: [claimComment(now - OVER_ROW_BOUND_MS)] }] });
  assert.equal(clock.length, 1, stderr);
  assert.match(clock[0].prompt, /#3472 \(PR, /);
  assert.match(clock[0].prompt, /#3465 \(row, claimed, /);
});

test("THE CLEANUP: nothing in `src` reads a head commit for the clock any more (`readHeadCommittedAt` and its `GH_READS` entry are deleted, not left beside it)", async () => {
  const gateModule = await import("../../work-gate.ts");
  const orgHealthModule = await import("../../work-gate/org-health.ts");
  assert.equal("readHeadCommittedAt" in gateModule, false);
  assert.equal("readHeadCommittedAt" in orgHealthModule, false);
  const { GH_READS } = await import("../../work-gate/reads/read-memo-and-exit.ts");
  assert.equal("conditionalOnQuietStalledPr" in GH_READS, false);
});
