// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh`, `herdr` or `git` is run; the rows, comments and listing are fixtures (a11ign/agent-org#1536)
import assert from "node:assert/strict";
import { test } from "node:test";
import { claimStallTick } from "../../work-gate/claim-stall-tick.ts";
import { claimRecordComment } from "../../row-claim.ts";
import type { TickOrder } from "./work-gate-verified-close.types.ts";

const MIN = 60_000;
const T0 = Date.parse("2026-10-11T09:00:00Z");
const CLAIMANT_ACCOUNT = "a11ign-ai-workers";
const SESSION = "worker-agent-org-4001";
const noGit = { git: () => ({ status: 0, out: "" }), exists: () => false, mtime: () => null };

const closesOf = (orders: ReturnType<typeof tick>) => orders.filter((o) => o.cause === "verified-close");
/**
 * The verified-close orders a tick over the fixture makes, which is the one question most tests ask.
 * @param given the options of the fixture
 */
const closesIn = (given: Parameters<typeof fixture>[0]) => closesOf(tick(fixture(given)));

/**
 * One gate tick at T0 over the fixture, the orders it returns as the gate hands them on. A tick that throws returns no orders either, so a test also reads its log for "could not run".
 * @param scene the fixture the tick reads
 * @param io the git, file-existence and file-time reads the tick makes
 * @param log receives each line the tick logs
 */
function tick(scene: ReturnType<typeof fixture>, io: object = noGit, log: string[] = []): TickOrder[] {
  return claimStallTick({ rows: scene.rows, claimedComments: scene.claimedComments, openPrs: [], mergedPrs: null, io, repo: "/repo", now: T0, restartAt: null,
    agents: scene.listing, agentSessions: null, stateDir: "/state", ledger: () => "", log: (line: string) => { log.push(line); }, trackers: [],
    read: () => ({}), write: () => {} } as never) as unknown as TickOrder[];
}

/**
 * The row, its one claim record (made `claimedMinutes` before T0), and one VERIFIED note by the claimant's account `noteMinutes` before T0.
 * @param given the row's options, each with a default
 * @param given.noteMinutes how many minutes before T0 the note was written
 * @param given.note the note's text
 * @param given.noteAuthor the account that wrote the note
 * @param given.status the claimant's listed state, idle or working
 */
function fixture({ noteMinutes = 16, note = "VERIFIED: the tests pass and the row's Done-when 1 is met.", noteAuthor = CLAIMANT_ACCOUNT, status = "idle" } = {}) {
  const row = { number: 4001, title: "row 4001", body: "", blockedBy: { nodes: [] }, labels: [{ name: "in-progress" }, { name: `session:${SESSION}` }, { name: "started" }] };
  const comments = [
    { id: "IC_claim", body: claimRecordComment({ session: SESSION, branch: "agent/x-4001", worktree: "../wt-4001" }),
      createdAt: new Date(T0 - 60 * MIN).toISOString(), author: { login: CLAIMANT_ACCOUNT } },
    { id: "IC_note", body: note, createdAt: new Date(T0 - noteMinutes * MIN).toISOString(), author: { login: noteAuthor } },
  ];
  return { rows: [row], claimedComments: [{ number: 4001, comments }], listing: [{ label: "ceo", status: "done" }, { label: "orchestrator", status: "done" }, { label: SESSION, status }] };
}

test("POSITIVE CONTROL (d): an idle claimant's VERIFIED note 16 minutes old makes the gate order the row closed, to product-manager, naming the row and the note", () => {
  const closes = closesIn({ noteMinutes: 16 });
  assert.equal(closes.length, 1, "the gate's tick orders the close (the population is not empty)");
  assert.equal(closes[0].session, "product-manager");
  assert.equal(closes[0].causeKey, "verified-close:4001");
  assert.match(closes[0].subject, /4001/, "the order names the row");
  assert.match(closes[0].prompt, /IC_note/, "the order names the note by its id");
  assert.match(closes[0].prompt, /16 MINUTES AGO/);
});

test("TWIN (d) at 14 minutes: the same claimant and note, 14 minutes old, orders nothing", () => {
  assert.deepEqual(closesIn({ noteMinutes: 14 }), []);
});

const brokenRevParse = { git: (_directory: string, arguments_: string[]) => (({ status: arguments_[0] === "rev-parse" ? null : 0, out: "" })), exists: () => false, mtime: () => null };

test("TWIN: a commit git will not answer does not order the row closed, and does not stop the tick (the row is held)", () => {
  const log: string[] = [];
  const closes = closesOf(tick(fixture({ noteMinutes: 16 }), brokenRevParse, log));
  assert.deepEqual(closes, []);
  assert.equal(log.some((line) => line.includes("could not run")), false, `the tick ran to its end: ${log.join("")}`);
});

test("TWIN: a claimant still WORKING is not idle, so its 16-minute VERIFIED note orders nothing", () => {
  assert.deepEqual(closesIn({ status: "working" }), []);
});

test("TWIN: a note by someone other than the claimant's account orders nothing", () => {
  assert.deepEqual(closesIn({ noteAuthor: "someone-else" }), []);
});

test("TWIN: a note that does not say VERIFIED or Done-when met orders nothing", () => {
  assert.deepEqual(closesIn({ note: "Looking at the diff now." }), []);
});

test("the bound is the detector's 15 minutes, inclusive: a note exactly 15 minutes old orders the close", () => {
  assert.equal(closesIn({ noteMinutes: 15 }).length, 1);
});

test("a comment by another seat, marked decided-by product-manager on the shared account, orders nothing, though it says Done-when met and refuses nothing", () => {
  assert.deepEqual(closesIn({ note: "Done-when items 1 and 2 met, per the hold-over.\n<!-- decided-by: product-manager -->" }), []);
});

test("a claimant's own note that says NOT CLOSING and a Done-when item NOT met orders nothing, even with VERIFIED in it", () => {
  assert.deepEqual(closesIn({ note: "VERIFIED the tests, but NOT CLOSING: Done-when 2 NOT met." }), []);
});

test("POSITIVE CONTROL (d-marked): the claimant's own self-marked VERIFIED note, 16 minutes old, still orders the close", () => {
  const closes = closesIn({ note: "VERIFIED: Done-when 1 met.\n<!-- decided-by: " + SESSION + " -->" });
  assert.equal(closes.length, 1, "the self-marked note is the claimant's");
  assert.match(closes[0].prompt, /IC_note/);
});
