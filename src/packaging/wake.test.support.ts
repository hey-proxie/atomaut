/**
 * Split out of `src/packaging/wake.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: ALL_IDLE, FAILED_CYCLE, GAPS_IN_A_TRIPPED_RUN, HANDOFF, HOST_DIR, NOBODY, REAL_ROSTER, REVIEW_REFUSED, ROSTER, ROW_FINE, ROW_IN_BUILD, ROW_ORDER, ROW_REVIEW_REFUSED, SESSIONS_JSON, SKIP_FIXTURE, SPARES, STANDING, STUB_MODE, UNKNOWN_NOW, UNKNOWN_PROMPT, UnknownSeat, VERDICTS, WAKE_ENTRY, agents, backlogOf, copyWakeWithDrainedRoster, deliver, deliverHandoffs, forge, herdrStub, holdsRowInBuild, ledgerOf, namesTheClock, noSettle, recorder, recordingHerdr, refusalText, runOfDeliveries, runPoolTick, runTick, spawned, unknownTick.
 */
// @ts-check

import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { deliver as settlingDeliver } from "../wake/fyi-queue.ts";
import { MAX_DELIVERIES } from "../wake/fyi-delivery-and-limits.ts";
import { HOME_CHECKOUT } from "../project-config.ts";
import { REPO } from "../project-identity.ts";
import { trackedTopLevelDirs } from "../region-paths.ts";
import { copyToolAndProject, importClosure } from "./copied-tool-fixture.ts";
import { SETTLE_TEST_CLOCK_ENV } from "../wake/fyi-delivery-and-limits.ts";
import { engineerRoles } from "../wake/pull-request-spawn-orders.ts";
import { handoffId, handoffQueuePath, readHandoffs } from "../wake/seat-reset.ts";
import { deliverHandoffs as settlingDeliverHandoffs } from "../wake/session-endings.ts";
import { sparePathsFrom } from "../wake/session-endings.ts";
import { startedPanes } from "./started-pane.ts";
import { dropUnknownHandoffs } from "../wake/session-endings.ts";
import { substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRowsWorld } from "../plugins/fakes/code-host-rows.ts";
import { hostFileWithoutStateDir } from "../lib/undeclared-host-fixture.ts";

export /** #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};

export const deliver: typeof settlingDeliver = (orders, agents, roster, deps) => settlingDeliver(orders, agents, roster, { ...deps, sleep: noSettle });

export const deliverHandoffs: typeof settlingDeliverHandoffs = (handoffs, agents, roster, deps) =>
  settlingDeliverHandoffs(handoffs, agents, roster, { ...deps, sleep: noSettle });

export const agents = (spec: Record<string, string>) =>
  Object.entries(spec).map(([label, status]) => ({ label, status }));

export const ROSTER = ["worker-capture", "worker-judge", "worker-tooling"];

export /** Narrowing that ASSERTS rather than casts -- a wrong shape fails here with the value, not at a cast. */
function refusalText(got: unknown): string {
  assert.ok(got && typeof got === "object" && "refusal" in got, `expected a refusal, got ${JSON.stringify(got)}`);
  return (got as { refusal: string }).refusal;
}

export function spawned(got: unknown): { args: string[]; profile: { kind: string; model: string; effort: string } } {
  assert.ok(got && typeof got === "object" && "args" in got, `expected a spawn, got ${JSON.stringify(got)}`);
  return got as { args: string[]; profile: { kind: string; model: string; effort: string } };
}

export /** A `herdr` that records every call and answers `workspace create` as the live org did on 2026-09-23. */
function recordingHerdr(refuse: (said: string) => boolean = () => false) {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (args: string[]) => {
    calls.push(args);
    const answered = pane(args);
    if (answered !== null) return answered;
    const said = args.join(" ");
    // Multi-line on purpose: a refusal quotes the FIRST line, and a test that never sees a second one
    // cannot tell a bounded excerpt from the whole message.
    if (refuse(said)) throw new Error(`herdr: refused\nstack frame nobody needs`);
    if (said.includes("workspace create")) {
      return JSON.stringify({
        result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } },
      });
    }
    return "{}";
  };
  return { calls, run, said: (verb: string) => calls.map((c) => c.join(" ")).filter((s) => s.includes(verb)) };
}

export const ROW_ORDER = {
  session: "engineers",
  cause: "ready-row-unclaimed",
  causeKey: "engineers/ready-row-unclaimed/2131",
  prompt: "Ready row #2131 is unclaimed. Claim it with `--session=<you>`.",
};

export /** Nobody is running: every engineer role is absent from herdr's workspace list. */
const NOBODY = agents({ ceo: "working", "product-manager": "working" });

export // #2279: THE PILOT COULD NOT FIRE. All three standing engineer roles are permanently occupied and only an ABSENT
// role is spawnable, so `spawnableRole` had nothing to start into -- reported live as three UNDELIVERED orders.
// The roster is the `sessions.json` engineer roles, so the fix is two addresses in that file and no new mechanism.
const STANDING = ["worker-capture", "worker-judge", "worker-tooling"];

export // #2403: the spares are a FAMILY (`worker-<n>`, n from 4), not five addresses, so the ones that hold a process in a
// fixture are named here; the roster `route` walks is the addresses the file lists.
const SPARES = ["worker-4", "worker-5", "worker-6", "worker-7", "worker-8"];

export const REAL_ROSTER = engineerRoles();

export /** #1604: this subtest reads the live roster in the project's `.agent-org/roles/sessions.json` (docs/project-tree-dependency.md, row 1604). It skips where the project's roster is not a11ign's, and runs wherever the tracked `packages/` tree is present. */
const SKIP_FIXTURE = trackedTopLevelDirs().includes("packages") ? false
  : "this reads the project's live engineer roster, which the fixture project does not hold as a11ign's own: it asserts a11ign's roster, which only the a11ign checkout carries";

export /**
 * #2227: THE RELATIONSHIP BETWEEN THE TWO TWO-HOUR CONSTANTS, DRIVEN ON THE BOUNDARY THAT DECIDED IT.
 *
 * A judgment cause is re-offered on the first tick whose gap REACHES `JUDGMENT_TTL_MS` (`readLedger`),
 * and a run resets only on a gap that STRICTLY EXCEEDS `RUN_IDLE_RESET_MS` (`startsNewRun`). Equal
 * constants made a gap of exactly one TTL do both at once, so whether a standing cause escalated turned on
 * `7200000` against `7200001`: a grid dividing two hours escalated after six, and any drift reset the run
 * and it never did. Every ledger below is the SHIPPED readers over a real ledger text, not a model of them.
 */
const runOfDeliveries = (first: number, gaps: number[]) => {
  let at = first;
  return [`${at}\tk`, ...gaps.map((gap) => `${at += gap}\tk`)].join("\n");
};

export const GAPS_IN_A_TRIPPED_RUN = MAX_DELIVERIES - 1;

export /**
 * THE NINE HOURS THIS COST. `MAX_DELIVERIES` exists to stop a cause that keeps coming back and going
 * nowhere. It counted every delivery a key had ever had -- so when `ceo/ready-row-unclaimed/1452` spent
 * all six of its deliveries in the morning while B4 genuinely blocked the row behind an open PR, and that
 * PR then merged, the row became claimable and the cap kept it silent for the rest of the day. It was the
 * queue's ONLY actionable job; eight agents sat idle behind it.
 *
 * A TIME WINDOW WAS TRIED FIRST AND CANNOT WORK: those six deliveries span 2h10m, because each waits out
 * the 20-minute liveness TTL, so any window wide enough for the cap to trigger still contains them. The
 * signal is not age. It is whether the cause STOPPED being true and started again -- and from the ledger
 * alone, a gap in DELIVERY is indistinguishable from a gap in EMISSION. So emission is written down.
 */
const ledgerOf = (lines: string[]) => lines.join("\n") + "\n";

export const HANDOFF = { id: handoffId("reviewer", "Draft #1963"), session: "reviewer",
  prompt: "Draft #1963", queuedAt: 1_000 };

export /** A `run` that records every herdr invocation and never refuses. */
function recorder(): { run: (a: string[]) => string; calls: string[][] } {
  const calls: string[][] = [];
  return { run: (a: string[]) => { calls.push(a); return ""; }, calls };
}

export /** `count` orders for one session, `gap` minutes apart, oldest first -- the shape that actually occurred. */
function backlogOf(session: string, count: number, now: number, gap = 10): {
  id: string; session: string; prompt: string; queuedAt: number;
}[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `handoff/${session}/${String(index).padStart(4, "0")}`,
    session,
    prompt: `report ${index}`,
    queuedAt: now - (count - index) * gap * 60_000,
  }));
}

export const WAKE_ENTRY = fileURLToPath(new URL("../wake.ts", import.meta.url));

export const STUB_MODE = 0o755; // the tick invokes `herdr` as a command, so the stub has to be runnable

export /** herdr answering with one session in `status`, or refusing outright when `status` is null. */
const herdrStub = (status: string | null) => (status === null
  ? "#!/bin/sh\nexit 1\n"
  : "#!/bin/sh\ncase \"$*\" in\n  *'workspace list') printf '%s' "
    + `'{"result":{"workspaces":[{"label":"product-manager","agent_status":"${status}"}]}}'`
    + " ;;\n  *) : ;;\nesac\n");

export /** One real tick: the queue on disk, the gate's orders on stdin, and herdr stubbed on PATH. */
function runTick({ queued, stdin = "", herdr = "working" as string | null }:
  { queued: { id: string; session: string; prompt: string; queuedAt: number }[];
    stdin?: string; herdr?: string | null }) {
  const dir = mkdtempSync(join(tmpdir(), "wake-tick-"));
  try {
    const ledger = join(dir, "wake-ledger");
    const stub = join(dir, "herdr");
    writeFileSync(stub, herdrStub(herdr));
    chmodSync(stub, STUB_MODE);
    writeFileSync(handoffQueuePath(ledger), queued.map((h) => JSON.stringify(h)).join("\n") + "\n");
    return spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${ledger}`], {
      input: stdin, encoding: "utf8",
      env: { ...process.env, HOME: dir, ATOMAUT_HOST: hostFileWithoutStateDir(), PATH: `${dir}:${process.env.PATH ?? ""}`, [SETTLE_TEST_CLOCK_ENV]: "0" },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const REVIEW_REFUSED = { number: 2213, head: "a".repeat(40), reviewDecision: "CHANGES_REQUESTED", dispute: null };

export /** A row whose PR is open and unanswered: `worker-judge`'s shape. */
const ROW_REVIEW_REFUSED = { number: 2155, declaresPaths: true, subIssues: 0,
  closingPr: { state: "OPEN" as const }, openPrNumber: 2213, openPrReview: REVIEW_REFUSED };

export /** A row with files owed and no PR: `worker-tooling`'s shape. */
const ROW_IN_BUILD = { number: 1926, declaresPaths: true, subIssues: 0, closingPr: undefined };

export /** A held row that blocks nothing: proposed, and its PR is not refused. */
const ROW_FINE = { number: 2000, declaresPaths: true, subIssues: 0, closingPr: { state: "MERGED" as const } };

export const ALL_IDLE = agents({ "worker-capture": "idle", "worker-judge": "idle", "worker-tooling": "idle" });

export const VERDICTS: Record<string, string | null> = {
  "worker-capture": "holds #1926 in build", "worker-judge": "CHANGES_REQUESTED on #2213", "worker-tooling": null,
};

export // THE VERDICT, OVER THE CODE HOST'S ROWS (A11-160, step 9): `engineerEligibility()` with its DEFAULT lookup asks the code host which rows `worker-judge` holds and
// refuses the engineer holding #1926 -- a row in build. The fake code host holds that row (the in-progress row carrying `session:worker-judge`, whose Region names a path under `docs/`,
// a directory both this repository and a11ign's tree track: `declaredRegionFiles` recognises only tracked ones, and a row declaring no file is not in build, #3073). No `gh` is stubbed.
// The process cases below keep the WIRING: `main` hands `deliver` the precheck, and an injected seam is exactly what a deleted call goes around.
function holdsRowInBuild() {
  const world = forge();
  world.repo = REPO; // the claim's lookups read the project's own tracker, which the world must be
  world.rows.set(1926, fakeRow(world, 1926, { body: "## Region\n\n- docs/messaging.md\n", labels: ["in-progress", "session:worker-judge"] }));
  return world;
}

export /**
 * A TRIPPED BREAKER MUST REACH A PERSON, NOT A JOURNAL.
 *
 * `MAX_DELIVERIES` is a circuit breaker and its reasoning is sound. What was missing is the half every
 * real breaker has: TRIPPING RAISES AN ALARM. This one wrote `STUCK <key>` to stderr and stopped.
 *
 * MEASURED 2026-09-21: two of `ceo`'s causes tripped, the tick printed `STUCK` every two minutes for
 * over half an hour, every session read idle, and the only thing that noticed was the chairman saying
 * "the AI agents have all stopped completely".
 */
/**
 * The fake code host the escalation and the drop ask (A11-160, step 9): the rows of `numbers`, open and bare. The label and the comment are written to the world, and the `run` a caller hands is not
 * consulted, so a test says nothing of GitHub's own answers.
 */
function forge(...numbers: number[]): FakeRowsWorld {
  const host = createFakeCodeHost();
  for (const number of numbers) host.rowsWorld.rows.set(number, fakeRow(host.rowsWorld, number));
  substituteCodeHost(host);
  return host.rowsWorld;
}

export /** A cycle line that FAILED: the drain lifts itself on it (#2324), so a tick given this offers a standing engineer. */
const FAILED_CYCLE = `${JSON.stringify({ role: "worker-4", row: 2131, at: 1, clean: false, why: "fixture" })}\n`;

export const SESSIONS_JSON = ".agent-org/roles/sessions.json";

export function runPoolTick({ cycles = FAILED_CYCLE as string | null, drainedRoster = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "wake-pool-"));
  try {
    const ledger = join(dir, "wake-ledger");
    // The drain is only in force where the roster marks a role `drain`: the real file marks none (#2505), so a tick
    // that must SEE the drain runs a copy whose roster does (`drainedRoster`). Without it a ledger line is unneeded;
    // with it, a failed cycle is the drain's own release, not a bypass of it.
    if (cycles !== null) writeFileSync(sparePathsFrom(ledger).cycles, cycles);
    const { entry, env: copyEnv } = drainedRoster ? copyWakeWithDrainedRoster(join(dir, "checkout")) : { entry: WAKE_ENTRY, env: {} };
    writeFileSync(join(dir, "herdr"), herdrStub("idle").replace("product-manager", "worker-judge"));
    writeFileSync(join(dir, "gh"), "#!/bin/sh\nexit 1\n"); // a `gh` that cannot answer: the tick's rows are unreadable, which is what the wiring cases below pin
    chmodSync(join(dir, "herdr"), STUB_MODE);
    chmodSync(join(dir, "gh"), STUB_MODE);
    const order = JSON.stringify({ ...ROW_ORDER, session: "engineers" });
    const ran = spawnSync(process.execPath, [entry, `--ledger=${ledger}`, "--roster=worker-judge"], {
      input: `${order}\n`, encoding: "utf8",
      env: { ...process.env, ATOMAUT_HOST: hostFileWithoutStateDir(), ...copyEnv, HOME: dir, PATH: `${dir}:${process.env.PATH ?? ""}`, [SETTLE_TEST_CLOCK_ENV]: "0" },
    });
    let written = "";
    try { written = readFileSync(ledger, "utf8"); } catch { written = ""; }
    return { ran, written };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export /**
 * `wake.ts` and its local-import closure, copied under `copyRoot` with a `sessions.json` that MARKS `worker-judge`
 * DRAINED. The real file marks nobody since #2505 retired the standing three, and `wake.ts` reads the roster from
 * the project's checkout with no seam, so the drain's WIRING (`main` handing `deliver` the drain) can only be driven as a process
 * against a copy whose project is the copy. The roster is the real file plus the three standing engineers as they stood at `90b65b787`, before the
 * spare family -- the same fixture `wake-drain.test.ts` builds. Returns the copied entry and the environment that points it at the copy.
 */
function copyWakeWithDrainedRoster(copyRoot: string): { entry: string; env: Record<string, string> } {
  const copy = copyToolAndProject(WAKE_ENTRY, importClosure(WAKE_ENTRY), copyRoot);
  const sessions = JSON.parse(readFileSync(join(HOME_CHECKOUT, SESSIONS_JSON), "utf8")) as { live: Record<string, unknown>[] };
  const standing = ["worker-capture", "worker-judge", "worker-tooling"]
    .map((name) => ({ name, role: "engineer", drain: true, brief: ".agent-org/roles/engineer.md" }));
  sessions.live.splice(sessions.live.findIndex((e) => e.family !== undefined), 0, ...standing);
  mkdirSync(join(copyRoot, dirname(SESSIONS_JSON)), { recursive: true });
  writeFileSync(join(copyRoot, SESSIONS_JSON), JSON.stringify(sessions));
  return copy;
}

export const HOST_DIR = fileURLToPath(new URL("../../host/", import.meta.url));

export const namesTheClock = (text: string) => text.includes(SETTLE_TEST_CLOCK_ENV);

export // agent-org#1416: an order for a session the org does not know is dropped once the bound has passed; a session that is working, or paused by the account limit, is not.
const UNKNOWN_NOW = Date.parse("2026-10-15T08:00:00Z");

export const UNKNOWN_PROMPT = "Sent to you by `ceo` (reply on the row):\n\nThe review of #1325 is still owed.";

export type UnknownSeat = { label: string; status: string; };

export /** One tick of the drop, reading the queue the way the tick does, so a drop made on one tick is not there on the next. */
function unknownTick(queuePath: string, agents: UnknownSeat[], now: number, { paused = false }: { paused?: boolean } = {}) {
  // `post` is the `run` the drop hands the code host's `commentOnRow`; the fake ignores it and writes the comment to the row (A11-160, step 9).
  return dropUnknownHandoffs(readHandoffs(queuePath), { agents, roster: [], isLead: () => false, holder: () => null,
    post: () => "", queuePath, paused, now });
}
