// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- one case runs the gate as a process with a stub `gh` on PATH under a scratch HOME, the rest hand the reads a stand-in `gh`; nothing here reaches the real one
/**
 * The host file is set first and the tool imported after it; org-health.test.ts explains the recorded project this runs against.
 * ONE CASE RUNS THE GATE AS A PROCESS, so the wiring from its claimed-rows read to its order is run on the real thing. The others call the same three steps in this process.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, chmodSync, cpSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxGitEnvironment } from "../lib/git-env.ts";
import { connectionOf } from "./rows-by-label-fixtures.ts";
import type { FakeRow } from "./rows-by-label-fixtures.types.ts";

const PROJECT_SCRATCH = mkdtempSync(join(tmpdir(), "outcome-clock-feed-project-"));
after(() => rmSync(PROJECT_SCRATCH, { recursive: true, force: true }));
const PROJECT = join(PROJECT_SCRATCH, "project");
cpSync(fileURLToPath(new URL("./fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(PROJECT_SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: PROJECT_SCRATCH, binDir: join(PROJECT_SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(PROJECT_SCRATCH, "workers"), leads: join(PROJECT_SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
execFileSync("git", ["init", "--quiet"], { cwd: PROJECT, env: sandboxGitEnvironment() });
process.chdir(PROJECT);

const { SIGNALS } = await import("../org-health/thresholds.ts");
const { claimRecordComment } = await import("../row-claim.ts");
const { readOpenRowFollowUps } = await import("../work-gate/row-follow-up-reads.ts");
const { claimedCommentsForClock } = await import("../work-gate/reads.ts");
const { orgHealthNow } = await import("../work-gate/org-health.ts");

const GATE_ENTRY = fileURLToPath(new URL("../work-gate.ts", import.meta.url));
const STUB_MODE = 0o755;
const MINUTE_MS = 60_000;
/** The bound is written out as 135 minutes, never as OVERDUE_ROW_MINUTES, for the reason outcome-clock.test.ts gives. This fixture sits two minutes past it, so a gate that takes a few seconds to run cannot move it across. */
const OVER_ROW_BOUND_MS = 137 * MINUTE_MS;
/** This fixture sits two minutes under the bound, so a gate that takes a few seconds to run cannot move it across. */
const UNDER_ROW_BOUND_MS = 133 * MINUTE_MS;
const iso = (ms: number) => new Date(ms).toISOString();
const label = (...names: string[]) => names.map((name) => ({ name }));
const BOT = { login: "a11ign-ai-workers" };

type Order = { session: string; cause: string; subject: string; discriminator: string; prompt: string };
type Row = { number: number; labels: { name: string }[] };

/**
 * A claim record as the REAL writer words it, so the reader is tested against the writer and not a copy of it.
 * @param session the worker's session name
 * @param at when the claim was made, in milliseconds since the epoch
 */
const claimComment = (session: string, at: number) => ({ body: claimRecordComment({ session, branch: `agent/x-${session}`, worktree: `../wt-${session}`, nothing: null }),
  createdAt: iso(at), author: BOT });
const claimedRow = (number: number): Row => ({ number, labels: label("in-progress", `session:worker-${number}`) });

/**
 * Run the gate against these reads and return what it offered for the clock and what it said on stderr. The stub answers the claimed-rows read before the generic by-label case, which says "no rows" to any other label or state, and before the open-rows read.
 * @param options what the stub `gh` answers
 * @param options.prs the open pull requests
 * @param options.rows the open rows
 * @param options.claimed the claimed rows with their comments, or "refused" to make that read fail the way an exhausted API pool does
 */
function gate({ prs = [], rows = [], claimed = [] }: { prs?: Record<string, unknown>[]; rows?: Row[]; claimed?: Record<string, unknown>[] | "refused" }) {
  const dir = mkdtempSync(join(tmpdir(), "outcome-clock-feed-gate-"));
  try {
    writeGateStub(dir, { prs, rows, claimed });
    return runGate(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeGateStub(dir: string, { prs, rows, claimed }: { prs: Record<string, unknown>[]; rows: Row[]; claimed: Record<string, unknown>[] | "refused" }): void {
  writeFileSync(join(dir, "prs.json"), JSON.stringify(prs));
  writeFileSync(join(dir, "rows.json"), JSON.stringify(rows));
  writeFileSync(join(dir, "claimed.json"), claimed === "refused" ? "[]" : connectionOf(claimed as FakeRow[]));
  writeFileSync(join(dir, "none.json"), connectionOf([]));
  const claimedRead = `"api graphql"*'states:OPEN,labels:[$label]'*"label=in-progress"*`;
  const claimedCase = claimed === "refused" ? `  ${claimedRead}) exit 1 ;;\n` : `  ${claimedRead}) cat "${dir}/claimed.json" ;;\n`;
  writeFileSync(join(dir, "gh"), `#!/bin/sh\ncase "$*" in\n  "pr list --state open"*) cat "${dir}/prs.json" ;;\n${claimedCase}`
    + `  "api graphql"*'labels:[$label]'*) cat "${dir}/none.json" ;;\n`
    + `  "api graphql"*'issues(states:CLOSED,first:$first,orderBy'*) printf '%s' '{"data":{"repository":{"issues":{"nodes":[]}}}}' ;;\n`
    + `  "issue list --state open --limit 500"*) cat "${dir}/rows.json" ;;\n  "pr list"*|"issue list"*) printf '%s' '[]' ;;\n  *) exit 1 ;;\nesac\n`);
  writeFileSync(join(dir, "journalctl"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(dir, "gh"), STUB_MODE);
  chmodSync(join(dir, "journalctl"), STUB_MODE);
}

function runGate(dir: string): { clock: Order[]; stderr: string } {
  const ran = spawnSync(process.execPath, [GATE_ENTRY], { encoding: "utf8", env: { ...process.env, A11IGN_ORG_HEALTH_SUPPRESSION: "off", HOME: dir, PATH: `${dir}:${process.env.PATH ?? ""}` } });
  const orders = ran.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Order);
  return { clock: overdueOf(orders), stderr: ran.stderr };
}

/**
 * The gate's steps from its claimed-rows read to its overdue orders, in this process: the follow-up reads, what the clock is handed of them, and org-health.
 * @param options what `gh` answers
 * @param options.rows the open rows
 * @param options.claimed the claimed rows with their comments, or "refused"
 */
function tick({ rows, claimed = [] }: { rows: Row[]; claimed?: Record<string, unknown>[] | "refused" }) {
  const said: string[] = [];
  const asked: string[] = [];
  const run = (args: string[]) => { asked.push(args.join(" ")); return answerAsGh(args, claimed); };
  const claimedComments = claimedCommentsForClock(rows, readOpenRowFollowUps(rows, { run }).claimedComments);
  const decideArgs = { prs: [], required: [], readyRows: [], prFiles: new Map(), rowBranches: [], openRows: [], primaryDrift: null, claimRefusals: [] };
  const orders = orgHealthNow({ prsRead: [], readyRead: [], openRowsRead: rows, claimedComments, decideArgs, decided: [] } as never, quietSeams(said)) as Order[];
  return { clock: overdueOf(orders), stderr: said.join(""), asked };
}

/**
 * What the stub `gh` of {@link writeGateStub} answers to the follow-up reads, without a process.
 * @param args the arguments `gh` is given
 * @param claimed the claimed rows with their comments, or "refused"
 */
function answerAsGh(args: string[], claimed: Record<string, unknown>[] | "refused"): string {
  const asked = args.join(" ");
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

const overdueOf = (orders: Order[]): Order[] => orders.filter((o) => o.cause === "org-health" && o.subject === SIGNALS.OVERDUE);

const UNREAD = /org-health: overdue UNKNOWN -- the claimed rows' comments could not be read/;

test("(1) A CLAIMED ROW PAST THE BOUND IS NAMED by the gate's own tick, its claim comment carried in `claimedComments`, the claimant commenting all the while", () => {
  const now = Date.now();
  const { clock, stderr } = tick({ rows: [claimedRow(3465)],
    claimed: [{ number: 3465, comments: [claimComment("worker-3465", now - OVER_ROW_BOUND_MS), { body: "still on it", createdAt: iso(now - MINUTE_MS), author: BOT }] }] });
  assert.equal(clock.length, 1, stderr);
  assert.equal(clock[0].session, "ceo");
  assert.match(clock[0].prompt, /#3465 \(row, claimed, open 2\.3 h, owner worker-3465\)/);
  assert.match(clock[0].discriminator, /^overdue@row#3465:claimed$/);
});

test("(2) THE SAME ROW JUST UNDER THE BOUND IS NOT NAMED, and the read that said so was not a refusal (the control: (1) is the same row two minutes older)", () => {
  const now = Date.now();
  const { clock, stderr } = tick({ rows: [claimedRow(3465)], claimed: [{ number: 3465, comments: [claimComment("worker-3465", now - UNDER_ROW_BOUND_MS)] }] });
  assert.deepEqual(clock, []);
  assert.doesNotMatch(stderr, UNREAD, "a row that is young is clear, not unknown");
});

test("(3) A REFUSED READ OF THE CLAIMED ROWS' COMMENTS IS REPORTED AS UNREAD, never as nothing overdue and never as a trip", () => {
  const { clock, stderr } = tick({ rows: [claimedRow(3465)], claimed: "refused" });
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
  const { clock, stderr } = gate({ prs: [pr], rows: [claimedRow(3465)], claimed: [{ number: 3465, comments: [claimComment("worker-3465", now - OVER_ROW_BOUND_MS)] }] });
  assert.equal(clock.length, 1, stderr);
  assert.match(clock[0].prompt, /#3472 \(PR, /);
  assert.match(clock[0].prompt, /#3465 \(row, claimed, /);
});

test("THE CLEANUP: nothing in `src` reads a head commit for the clock any more (`readHeadCommittedAt` and its `GH_READS` entry are deleted, not left beside it)", async () => {
  const gateModule = await import("../work-gate.ts");
  const orgHealthModule = await import("../work-gate/org-health.ts");
  assert.equal("readHeadCommittedAt" in gateModule, false);
  assert.equal("readHeadCommittedAt" in orgHealthModule, false);
  const { GH_READS } = await import("../work-gate/reads/read-memo-and-exit.ts");
  assert.equal("conditionalOnQuietStalledPr" in GH_READS, false);
});
