import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { routeEngineer, type Routed } from "../engineer-route.ts";
import { decisionLogPathFrom, decisionSwitchesPath, readSwitches } from "../decision-provider.ts";
import { printDiagnostic, processState } from "../triage-provider.ts";
import { failingAssertionLines, type Gh } from "../ci-failure-class.ts";
import { agentTierProfile, namesAgent } from "../agent-label.ts";
import { haikuTierProfile, type TierProfile } from "../worker-profile.ts";
import { HOME_SETTINGS } from "../project-config.ts";
import { REPO } from "../project-identity.ts";
import { withOrchestratorOneShot } from "../orchestrator-one-shot.ts";
import { withCeoOneShot } from "../ceo-one-shot.ts";
import { worktreeOwner } from "../worktree-owner.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { firstLine, herdrReason } from "../herdr-agents.ts";
import { liveToolVersion } from "../lib/tool-version.ts";
import { readState as readSelftestState, selftestPaths, worthAChild } from "../messaging/selftest-state.ts";
import { commandProgram } from "../command-program.ts";
import { rows } from "../plugins/rows.ts";
import type { SpareCycle } from "./fyi-delivery-and-limits.ts";
import { handoffQueuePath, ledgerPathFrom, queueHandoff } from "./seat-reset.ts";
import { EXIT, defaultGh, rowMention, type RowRef } from "./exit-and-limits.ts";
import { rowRefOfOrder, type ClaimedRow, type SpawnClaimer } from "./pull-request-spawn-orders.ts";
import { HOST_REPOS, PRIMARY_CHECKOUT, trackerRepositoryOf } from "./fyi-queue.ts";
import { SEAT_START_FLAGS, seatFirstPrompt, seatStartFlags } from "../ticket-mode/liaison/seat-launch.ts";
import { childRefusalLine, consecutiveClean, drainInForce, installOfClaimLine, isReleaseLine, keyedClone, tickAnswerOf, verdictLine } from "./release-line-and-seats-m1.ts";
export { activeDrain, consecutiveClean, drainInForce, drainedRoles, isReleaseLine, keyedClone, layoutUnder, rerunRedOnServerError, rowOfOrder, sayClaimRefusal, sayToolchainRefusal, spawnClaimability, startAbsentSeats, verdictLine, worktreeToolchainReason } from "./release-line-and-seats-m1.ts";

export { SEAT_START_FLAGS, seatFirstPrompt, seatStartFlags };

/** #1950's bar: consecutive clean spawn-and-teardown cycles before `ceo` files the retirement row. */
export const CLEAN_CYCLES_TARGET = 20;

/** The most the self-test's tick call may take: it never waits for a seat (it remembers a queued entry), so this is a herdr call or two and a hung child is killed, not waited on. */
const SELFTEST_STEP_TIMEOUT_MS = 120_000;

/**
 * THE TICK'S STEP FOR THE CHAIRMAN'S PATH (#3540): after a release that touched the messaging code, the queue or the roster's readers, send ONE synthetic inbound through it and read
 * the result. `messaging/selftest.ts --tick` DECIDES (a pure function of two tags and a file list, so a quiet tick costs one `git` call and no turn), runs, and prints one JSON line;
 * this step only delivers what that line says is owed to `ceo`. It is the queue's writer because `src/messaging/` may not name the queue, and a RED goes to `ceo`'s queue and NEVER to the chairman.
 *
 * Run as a CHILD so a self-test that throws or hangs costs this step and not the tick. A line that cannot be read says so on every tick, as a seat that cannot be started does.
 *
 * @param [deps] the child's seams: the spawner, the program, the queue file, the clock and the question
 * @param deps.spawn the spawner of the child, `spawnSync` by default
 * @param deps.program the program the child runs, `messaging:selftest` by default
 * @param deps.queueFile the queue the report is written to, the handoff queue by default
 * @param deps.now the clock's reading, for the queue entry and the question
 * @param deps.ask the question, injectable for a test
 * @returns one line per thing worth a journal read; `[]` when the self-test had nothing to say
 */
export function checkChairmanPath({ spawn = spawnSync, program = commandProgram("messaging:selftest"), queueFile = handoffQueuePath(ledgerPathFrom([])), now = Date.now(),
  ask = () => worthAChild({ state: readSelftestState(selftestPaths(homedir()).state), current: liveToolVersion(), now }) }: { spawn?: typeof spawnSync; program?: string; queueFile?: string; now?: number; ask?: () => ReturnType<typeof worthAChild>; } = {}): string[] {
  // A QUIET TICK STARTS NO PROCESS (a tick that does nothing is pinned at one `node` by `work-tick-cost.test.ts`): the question is answered from the state file and the tag.
  let asked: ReturnType<typeof worthAChild>;
  try {
    asked = ask();
  } catch (err) {
    return [`MESSAGING SELFTEST NOT RUN: it could not be asked whether a run is due (${herdrReason(err)})`];
  }
  if (!asked.spawn) return asked.line === null ? [] : [asked.line];
  const child = spawn(process.execPath, [program, "--tick"], { encoding: "utf8", timeout: SELFTEST_STEP_TIMEOUT_MS });
  const answer = tickAnswerOf(child);
  if (answer === null) return [childRefusalLine(child)];
  if (typeof answer.report === "string") queueHandoff(queueFile, { session: "ceo", prompt: answer.report, decision: false, fyi: false, now });
  return answer.lines ?? [];
}

/**
 * `spawn:cycles` -- #1950's 20 as a command's output rather than a comment.
 *
 * AN EMPTY LEDGER IS NOT `0` and exits non-zero: "no cycle has run" and "the run was broken at zero" are
 * different statements, and a count that printed `0` for the first would be read by whoever is deciding whether
 * the condition is near. The last line is printed verbatim, so the run length can be checked against it.
 *
 * @param ledger oldest first @param drained the drain `sessions.json` marks
 */
export function cyclesReport(ledger: SpareCycle[], drained: string[]): { exit: number; stdout: string; stderr: string; } {
  const { run, empty } = consecutiveClean(ledger);
  if (empty) {
    return { exit: EXIT.ATTENTION, stdout: "", stderr: "spawn:cycles: the ledger is EMPTY -- no spawn-and-teardown "
      + "cycle has ended yet, so nothing has been counted. That is NOT 0 of "
      + `${CLEAN_CYCLES_TARGET}: a run of zero would mean a cycle failed.\n` };
  }
  const last = ledger[ledger.length - 1];
  const legacy = ledger.filter((line) => !Array.isArray(line.rows)).length;
  const held = drainInForce(ledger)
    ? `IN FORCE on ${drained.join(", ") || "no role (no role is marked drain)"}`
    : "LIFTED -- the last cycle was not clean, so the standing engineers claim again until `ceo` re-arms it";
  return { exit: 0, stderr: "", stdout: `clean cycles in the current run: ${run} of ${CLEAN_CYCLES_TARGET}\n`
    + `last ledger line: ${JSON.stringify(last)}\n`
    + `ledger lines: ${ledger.length}\n`
    + `legacy lines counted for nothing (no rows field, #2407): ${legacy}\n`
    + `release lines counted for nothing (claims the gate took back, #2470): ${ledger.filter(isReleaseLine).length}\n`
    + `drain: ${held}\n` };
}

/**
 * THE KEY A ROUTE IS FILED UNDER (a11ign/agent-org#756): the bare number for the first tracker's row, `agent-org#7` for another's, so a keyed row never takes the route of the
 * first tracker's row of the same number. The first tracker's stays a number, as every reader of the routes already has it.
 */
export type RouteKey = number | string;

// --- agent-org#1169: A REBUILT WORKTREE IS NOT HANDED TO ITS WORKER UNTIL `typescript` RESOLVES FROM IT ---

/** The key in `decisions.json` that turns the rebuild check ON. Absent, or any value but `true`, is OFF: a claimed tree is handed over as it is, as before. */
export const REBUILD_CHECK_SWITCH = "worktree.rebuildCheck";

/**
 * Whether the rebuild check is ON. `readSwitches` types its keys as decision uses and this key is not one, so the key is read by name here; the file's
 * contract (booleans only) is what makes that safe.
 */
export function rebuildCheckOn(path: string = decisionSwitchesPath(HOME_SETTINGS)): boolean {
  const switches: Record<string, unknown> = readSwitches(path, { diagnostic: printDiagnostic, state: processState, read: readFileSync });
  return switches[REBUILD_CHECK_SWITCH] === true;
}

/** Where `row-claim` lives, resolved from THIS file: the claim a spawn runs is the code the tick itself runs. */
export const ROW_CLAIM = fileURLToPath(new URL("../row-claim.ts", import.meta.url));

/** One `git fetch` plus a claim (which fetches again and reads GitHub) -- generous, because a killed claim can land writes. */
const CLAIM_TIMEOUT_MS = 120_000;

/** A branch slug is a hint to a human reading the branch list, so a few words of the title are enough. */
const SLUG_WORDS = 4;
const SLUG_MAX_CHARS = 40;

/**
 * One process run, without `execFileSync`'s throw: the status decides what a claim MEANS (a refusal and a claim that landed and then failed are different exits), so it is read, not caught.
 */
export type Exec = (command: string, args: string[], options: { cwd: string, env: Record<string, string> }) => { status: number | null, output: string };

export const defaultExec: Exec = (command, args, { cwd, env }) => {
  const ran = spawnSync(command, args, { cwd, env: sandboxGitEnv(env), encoding: "utf8", timeout: CLAIM_TIMEOUT_MS });
  return { status: ran.status, output: `${ran.stdout ?? ""}${ran.stderr ?? ""}${ran.error ? ran.error.message : ""}` };
};

/** Exits of a claim that HELD: `STARTED` (0), and `STARTED ... BUT the Project Status could not be moved` (3, still claimed). */
export const CLAIM_LANDED = Object.freeze([0, 3]);

/** Exits after which the claim did NOT land: `NOT CLAIMED` (1) and `could not determine`/the launch refusal (2). */
const CLAIM_NOT_LANDED = Object.freeze([1, 2]);

/**
 * The spawner's claim: `row-claim claim <row> --session=<role> --branch=agent/<slug>-<row> --worktree=../wt-<row>`,
 * run from the role's own launch worktree under the environment the agent will run in (`spawnEnvironment`), because a
 * claim writes labels and comments and must be attributed to the account the agent acts as (#916).
 *
 *
 *   every one a seam, so the claim is testable without a host: the defaults are the tick's own. `cloneOf` answers "where is the clone of
 *   this tracker key's repository" for a keyed row (#4685), by default `host.json`'s `clones`. `settle` drops a
 *   leftover registry entry for the role BEFORE the claim (see {@link settleAbsentInstance}, #2407). `kept` answers "did a release leave a
 *   worktree for this row" (#2470): the claim then ADOPTS it -- `--adopt=<the released holder>` on the recorded branch and path, creating
 *   nothing -- and `forget` drops the record once it has
 */
export function spawnClaimer({ exec = defaultExec, exists = existsSync, worktreesDir = HOST_REPOS,
  primary = PRIMARY_CHECKOUT, cloneOf = keyedClone, settle = () => {}, kept = () => null, forget = () => {}, readRow = readRowForTier, switchPath, routes }: {
        exec?: Exec; exists?: (path: string) => boolean; worktreesDir?: string; primary?: string; cloneOf?: (key: string) => { clone: string; } | { refusal: string; };
        settle?: (role: string) => void; kept?: (row: number) => KeptClaim | null; forget?: (row: number) => void;
        readRow?: (row: number, key?: string) => RowForTier; switchPath?: string; routes?: ReadonlyMap<RouteKey, Routed>;
    } = {}): SpawnClaimer {
  return {
    claim(order, role, env) {
      const ref = rowRefOfOrder(order);
      if (ref === null) return { refusal: `cannot tell which row "${order.causeKey}" is about, so cannot claim it` };
      const { key, number: row } = ref;
      // A KEYED ROW IS CLAIMED FROM ITS OWN CLONE (#4685): the launch tree, the fetch and the worktree the claim creates are of the repository the
      // row's work is in, as `reviewRepoRootOf` does for a keyed reviewer. The first tracker's primary would make a worktree of the wrong repository.
      const home = key === "" ? { clone: primary } : cloneOf(key);
      if ("refusal" in home) return { refusal: `cannot claim ${rowMention(ref)}: ${home.refusal}` };
      settle(role);
      const launch = launchWorktree(role, { exec, exists, worktreesDir, primary: home.clone });
      if ("refusal" in launch) return launch;
      // The kept-tree ledger is keyed by the FIRST tracker's row number, so a keyed row neither reads it nor writes it.
      const record = key === "" ? kept(row) : null;
      const left = settleGoneKept(record ?? treeOfClosedPrBranch(order, { exec, primary: home.clone, env }), { exists, exec, primary: home.clone, env, forget: () => { if (key === "") forget(row); } }).left;
      const { claimed, args } = claimTarget({ ref, order, role, launchDir: launch.dir, worktreesDir, left, exists });
      const ran = exec("node", [ROW_CLAIM, ...args], { cwd: launch.dir, env });
      const landed = /^STARTED/m.test(ran.output) && CLAIM_LANDED.includes(Number(ran.status));
      if (landed && exists(claimed.worktree)) return claimLanded({ claimed, key, row, ran, forget });
      return claimUnheld({ ref, role, env, exec, claimed, ran });
    },
    release: (claimed, role, env) => releaseClaim(claimed, role, env, exec),
    tier: (claimed) => tierOfRow({ key: claimed.key ?? "", number: claimed.row }, { readRow, switchPath, routes }),
  };
}

/** What a claim that landed and created its tree needs to finish: the claim, the row's key and number, what the claim command printed, and the forgetter of kept records. */
type LandedPr = Readonly<{ claimed: ClaimedRow; key: string; row: number; ran: ReturnType<Exec>; forget: (row: number) => void; }>;

/**
 * The claim a landed run leaves behind: an adopted tree's kept record is forgotten when the row is the first tracker's, and the claim's reported
 * install is added to what is returned when its STARTED line names one.
 * @param pr the claim, the row's key and number, what the claim command printed, and the forgetter of kept records
 */
function claimLanded(pr: LandedPr): ClaimedRow {
  if (pr.claimed.adopted !== undefined && pr.key === "") pr.forget(pr.row);
  const install = installOfClaimLine(pr.ran.output);
  return install === undefined ? pr.claimed : { ...pr.claimed, install };
}

/** What a claim that did not hold is reported with: the row's ref, the role and env it was claimed as, the spawner, the claim itself and what the claim command printed. */
type UnheldPr = Readonly<{ ref: RowRef; role: string; env: Record<string, string>; exec: Exec; claimed: ClaimedRow; ran: ReturnType<Exec>; }>;

/**
 * The refusal a claim that did not hold is reported as: why it did not hold -- the tree it named was not created, or the claim's own verdict line --
 * and the clause saying whether the claim was released again (it is released unless the claim did not land at all, when nothing was written to undo).
 * @param pr the row's ref, the role and env, the spawner, the claim itself and what the claim command printed
 */
function claimUnheld(pr: UnheldPr): { refusal: string; } {
  const landed = /^STARTED/m.test(pr.ran.output) && CLAIM_LANDED.includes(Number(pr.ran.status));
  const why = landed ? `${pr.claimed.worktree} was not created` : verdictLine(pr.ran.output);
  const undone = landed || !CLAIM_NOT_LANDED.includes(Number(pr.ran.status)) ? releaseClaim(pr.claimed, pr.role, pr.env, pr.exec) : "";
  return { refusal: `the claim of ${rowMention(pr.ref)} as ${pr.role} did not hold (${why})${undone}` };
}

/**
 * Release a claim this call made and could not use -- `row-claim decline`, which also removes the worktree it created
 * and refuses by name if that is dirty. NEVER THROWS, and says what remained, like {@link closedNote}.
 *
 *
 *
 * @returns a clause to append to the refusal being reported
 */
function releaseClaim(claimed: ClaimedRow, role: string, env: Record<string, string>, exec: Exec): string {
  // AN ADOPTED TREE IS NEVER REMOVED BY THE UNDO (#2470): unlike one this call just made, it holds another instance's work.
  const name = rowMention({ key: claimed.key ?? "", number: claimed.row });
  const tracker = claimed.key === undefined || claimed.key === "" ? [] : [`--tracker=${claimed.key}`];
  const ran = exec("node", [ROW_CLAIM, "decline", String(claimed.row), `--session=${role}`, ...tracker,
    ...(claimed.adopted ? ["--keep-worktree"] : [])], { cwd: claimed.launchDir, env });
  if (ran.status === 0) return ` -- the claim on ${name} was released`;
  return ` -- AND the claim on ${name} could NOT be released (${verdictLine(ran.output)}): the row is held by `
    + `"${role}" with no process, which nothing reads as a fault -- run \`node packages/agent-org/src/row-claim.ts `
    + `decline ${claimed.row} --session=${role}${tracker.map((flag) => ` ${flag}`).join("")}\` from a linked worktree`;
}

/**
 * The linked worktree the claim is LAUNCHED from, created for the address if it has none.
 *
 * THE CLAIM NEEDS A LINKED-WORKTREE LAUNCH (`launchGate`), and the tick runs from the primary checkout -- so the spawner
 * needs a directory that is not the primary and is not somebody else's. `role-<name>` is the address's own: a spawn is
 * only made for a role no process holds, so nobody is working in it, which is exactly what the "any other linked
 * worktree" the order used to offer could not promise. It is created DETACHED at `origin/main` (no branch to collide
 * with), and an existing one is brought to `origin/main` only when that cannot lose anything: detached and clean. The
 * claim's own stale-rule guard is the backstop for one left behind, and it says so in the refusal.
 */
export function launchWorktree(role: string, { exec, exists, worktreesDir, primary }: { exec: Exec; exists: (path: string) => boolean; worktreesDir: string; primary: string; }): { dir: string; } | { refusal: string; } {
  const dir = join(worktreesDir, `role-${role}`);
  const git = (args: string[], cwd: string) => exec("git", args, { cwd, env: {} });
  const fetched = git(["fetch", "--quiet", "origin"], primary);
  if (fetched.status !== 0) return { refusal: `git fetch origin failed (${verdictLine(fetched.output)})` };
  if (!exists(dir)) {
    const made = git(["worktree", "add", "--detach", dir, "origin/main"], primary);
    return made.status === 0 ? { dir } : { refusal: `could not create ${dir} (${verdictLine(made.output)})` };
  }
  const onBranch = git(["symbolic-ref", "-q", "HEAD"], dir).status === 0;
  const dirty = git(["status", "--porcelain", "--untracked-files=no"], dir).output.trim() !== "";
  // BEST EFFORT, and its failure is not a refusal: a tree that cannot be moved is still a launch directory, and the
  // stale-rule guard names the case where it matters.
  if (!onBranch && !dirty) git(["checkout", "--quiet", "--detach", "origin/main"], dir);
  return { dir };
}

/**
 * THE PROFILE OF A CLAIMED ROW, or `null` for the ordinary one, for the row `ref` names. Its `readRow` reads the row from its OWN tracker, `routes` are the tick's resolved routes and
 * `switchPath` is the Haiku trial's switch. An `agent:` label (2026-12-06: which PRODUCT the row is assigned to, `agent-label.ts`) DECIDES FIRST, before any route and the Haiku trial
 * alike: a route is a claude cost rung (#4629), and a row that names its product is not a claude cost question. Reading the label first is the only order that works in production:
 * `routesForStarts` resolves a route for every row it looks at and `routeEngineer` always answers one, so a route consulted first would shadow the label on every row within
 * `ROUTE_AHEAD` (PR review, 2026-12-06). With no agent label, the route decides, then the `tier:haiku` label alone (a11ign/a11ign#4382); the Haiku trial stays the first tracker's,
 * a keyed row's `tier:haiku` being another row's there.
 *
 * A ROW THAT CANNOT BE READ GETS THE ORDINARY PROFILE, EVEN WITH A ROUTE IN THE MAP, and the log says so. That is the fail-safe outcome, not a fail-open one: every label this reads
 * can only LOWER the worker (`tier:haiku`, a cheaper route rung) or SWAP its product (`agent:`), and the refusing labels (`lane:ceo`, `needs:chairman`, a CI Region) only refuse
 * those lowerings -- each refusal yields exactly this ordinary profile. So an unread row is never granted a lowering or another product, and it gets what a refused label gets.
 * Refusing the spawn instead would release a row whose claim has already landed over a read that failed. The chairman's decision, recorded in A11-561's Decisions (2026-12-06).
 */
function tierOfRow(ref: RowRef, { readRow, switchPath, routes }: { readRow: (row: number, key?: string) => RowForTier; switchPath?: string; routes?: ReadonlyMap<RouteKey, Routed> }): TierProfile | null {
  const read = readForTier(ref, readRow);
  if (read === null) return null;
  if (namesAgent(read.labels)) return agentTierProfile({ number: ref.number, ...read }, { log: sayOnStderr });
  const routed = routes?.get(routeKeyOf(ref));
  if (routed !== undefined) return routedProfile(ref, routed);
  return ref.key === "" ? haikuTierProfile({ number: ref.number, ...read }, { switchPath, log: sayOnStderr }) : null;
}

/** The row `ref` names, read with `readRow`, or `null` -- said on stderr -- when the read fails. */
function readForTier(ref: RowRef, readRow: (row: number, key?: string) => RowForTier): RowForTier | null {
  try {
    return readRow(ref.number, ref.key);
  } catch (err) {
    sayOnStderr(`wake: could not read ${rowMention(ref)} for the tier and agent checks (${firstLine(err)}) -- the ordinary profile.`);
    return null;
  }
}

/** The profile the route `routed` resolved for the row `ref`, said on stderr. */
function routedProfile(ref: RowRef, routed: Routed): TierProfile | null {
  sayOnStderr(`wake: ${rowMention(ref)} routed ${routed.route} via ${routed.via} (${routed.why}).`);
  return routed.profile;
}

/** Writes `line` to stderr, the tick's log. */
function sayOnStderr(line: string): void {
  process.stderr.write(`${line}\n`);
}

export function routeKeyOf({ key, number }: RowRef): RouteKey {
  return key === "" ? number : `${key}#${number}`;
}

type RowForTier = { labels: string[]; body: string; title?: string };

/** The title, labels and body of a row, one `gh` read; THROWS when it fails, and {@link tierOfRow} says so. */
export function readRowForTier(row: number, key = ""): RowForTier {
  const repo = key === "" ? REPO : trackerRepositoryOf(key);
  if (repo === null) throw new Error(`the project declares no tracker "${key}"`);
  return rows().labelsBodyTitleOf({ repo, number: row, run: defaultGh });
}

/**
 * #1533: THE TWO ONE-SHOT LANES' WRAPPERS, each handed the row readers the tick reads with. A wrapper given no reader converts NO row (it fails closed), which is what the
 * orchestrator's lane did after #1527 until this passed them; `readRow` is a parameter so a test stubs the read, and the tick takes the default.
 */
export function withOneShotLanes<T extends { session: string; cause?: string; causeKey: string; }>(orders: readonly T[], { enabled, readRow = readRowForTier }: {
  enabled?: () => boolean;
  readRow?: (row: number, key?: string) => RowForTier;
} = {}): readonly T[] {
  return withCeoOneShot(withOrchestratorOneShot(orders, { enabled, rowOf: rowRefOfOrder, readRow }), { enabled, rowOf: rowRefOfOrder, readRow });
}

/** How many of the tick's start orders are routed ahead: a tick starts one engineer (`MAX_SPAWNS_PER_TICK`) and a chairman row may start more, so this is not the whole shelf. */
export const ROUTE_AHEAD = 3;

/**
 * #4629: THE ROUTE OF EACH ROW THE TICK MAY START, resolved BEFORE the (synchronous) delivery, keyed by {@link routeKeyOf}. Another tracker's row is routed too (a11ign/agent-org#756):
 * it is read from THAT tracker, filed under its keyed ref and logged under `row-<key>-<n>`, so it neither takes nor gives the route of the first tracker's row of the same number.
 * A row that cannot be read or routed is simply absent, and then {@link tierOfRow} does what it did before. Never throws: the route lowers cost and must not cost a start.
 */
export async function routesForStarts(orders: readonly { causeKey: string }[], { host, ledgerPath, readRow = readRowForTier, route = routeEngineer, projectDir = HOME_SETTINGS, switchPath }: {
  host: Parameters<typeof routeEngineer>[1]["host"]; ledgerPath: string; readRow?: (row: number, key?: string) => RowForTier; route?: typeof routeEngineer; projectDir?: string; switchPath?: string;
}): Promise<Map<RouteKey, Routed>> {
  const refs = orders.map(rowRefOfOrder).filter((ref): ref is RowRef => ref !== null).slice(0, ROUTE_AHEAD);
  const deps = { host, switchesPath: decisionSwitchesPath(projectDir), logPath: decisionLogPathFrom(ledgerPath), haikuSwitchPath: switchPath };
  const found = await Promise.all(refs.map((ref) => routeOfStart(ref, { readRow, route, deps })));
  return new Map(found.filter((entry) => entry !== null));
}

type StartRouting = { readRow: (row: number, key?: string) => RowForTier; route: typeof routeEngineer; deps: Parameters<typeof routeEngineer>[1] };

/** The route of the start row `ref`, read and routed with `routing`, or `null` -- said on stderr -- when it cannot be read or routed. Never throws. */
async function routeOfStart(ref: RowRef, routing: StartRouting): Promise<readonly [RouteKey, Routed] | null> {
  try {
    return await routeOfRead(ref, routing.readRow(ref.number, ref.key), routing);
  } catch (err) {
    sayOnStderr(`wake: could not route ${rowMention(ref)} (${firstLine(err)}) -- the ordinary profile.`);
    return null;
  }
}

/**
 * The route of the row `ref` whose labels, body and title `read` holds, asked of the provider `routing` names. AN AGENT-LABELLED ROW IS NOT ROUTED (PR review, 2026-12-06): routes are claude
 * cost rungs, and the row has named its product -- `tierOfRow` decides it from the label before any route, so routing it would only spend a provider question on an answer nothing
 * reads and log a "routed" line the spawn then ignores. The row is left out of the map, and the log says which product decided instead.
 */
async function routeOfRead(ref: RowRef, read: RowForTier, routing: StartRouting): Promise<readonly [RouteKey, Routed] | null> {
  if (namesAgent(read.labels)) {
    sayOnStderr(`wake: ${rowMention(ref)} carries an agent: label -- not routed; the label decides the worker (routes are claude cost rungs).`);
    return null;
  }
  const row = { number: ref.number, ...(ref.key === "" ? {} : { key: ref.key }), title: read.title ?? "", labels: read.labels, body: read.body };
  return [routeKeyOf(ref), await routing.route(row, routing.deps)] as const;
}

/**
 * #4888: THE RED-CHECK ORDER AND THE REVIEWER'S ORDER ARE EACH PUT TO THE PROVIDER, here, at the one async seam the tick has. `work-gate.ts` is synchronous end to end, so the gate cannot
 * await a provider; it writes the order, and the tick classifies it just before delivery, beside {@link routesForStarts}. Both are capped at {@link ENRICH_AHEAD} per tick, never throw, and
 * leave an order as the gate wrote it whenever the facts could not be read or no provider answered.
 */
export const ENRICH_AHEAD = 3;
export type EnrichDeps = { host: Parameters<typeof routeEngineer>[1]["host"]; ledgerPath: string; projectDir?: string; gh?: Gh };

export const enrichDecisionDeps = ({ host, ledgerPath, projectDir = HOME_SETTINGS }: EnrichDeps, id: string) =>
  ({ host, switchesPath: decisionSwitchesPath(projectDir), logPath: decisionLogPathFrom(ledgerPath), id });

/** The failing assertion(s) a same-head re-fail's order carries, or `null` when the log named none. */
export function refailNote(errorLines: readonly string[]): string | null {
  const lines = failingAssertionLines(errorLines);
  return lines.length === 0 ? null : `The failing assertion, from this run's log:\n${lines.map((line) => `    ${line}`).join("\n")}`;
}

/**
 * #3892: THE TREE A REPLACEMENT IS BUILT IN, when no release left a record of one. The gate offered the row for a branch whose pull request was CLOSED unmerged
 * and says which branches (`order.replaces`); the previous holder's tree is on the host, still on that branch, and `--adopt` is the one claim #2014 leaves open for a
 * branch that is on `origin`. A release that recorded no branch or worktree (#3505's: "No branch or worktree is recorded") left `kept` nothing to answer, so the
 * spawn made a FRESH claim at `../wt-<row>` -- a path that already existed, or a branch #2014 refuses -- and was refused every tick.
 *
 * ONLY FOR AN ORDER THAT CARRIES `replaces`, and only a tree that is STAMPED (`.a11y-owner`) and READS: an unstamped tree is nobody's to adopt and a tree whose status cannot be read
 * could hold work this would then hide, so each is `null`, and the claim goes on as it did and says its own refusal. `row-claim` still decides (it re-checks the stamp and the branch).
 */
function treeOfClosedPrBranch(order: { replaces?: { branch: string; }[]; }, { exec, primary, env }: { exec: Exec; primary: string; env: Record<string, string>; }): KeptClaim | null {
  const wanted = (order.replaces ?? []).map(({ branch }) => branch);
  if (wanted.length === 0) return null;
  const listed = exec("git", ["worktree", "list", "--porcelain"], { cwd: primary, env });
  if (listed.status !== 0) return null;
  for (const block of listed.output.split("\n\n")) {
    const worktree = /^worktree (.+)$/m.exec(block)?.[1];
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
    if (worktree === undefined || branch === undefined || !wanted.includes(branch)) continue;
    const from = worktreeOwner(worktree);
    const status = exec("git", ["status", "--porcelain"], { cwd: worktree, env });
    const ahead = exec("git", ["rev-list", "--count", `origin/${branch}..HEAD`], { cwd: worktree, env });
    if (from === null || status.status !== 0 || ahead.status !== 0) continue;
    return { worktree, branch, from, at: Date.now(), why: "its pull request was closed unmerged",
      dirty: status.output.split("\n").filter((line) => line.trim() !== "").length, unpushed: Number(ahead.output.trim()) || 0, replaces: true };
  }
  return null;
}

/**
 * A KEPT RECORD WHOSE TREE IS GONE IS NO RECORD (#2864). A release keeps a tree "for the next instance" and records it; whoever later removes the
 * tree (a merge-cleanup sweep, `endFinishedSpares`, a person) removes the tree and nothing else, so the record outlived it and the branch stayed
 * behind -- and the claim that should have started afresh refused over that leftover local branch (`--branch=... ALREADY EXISTS locally`) every
 * tick, for over an hour on #2846. The record is dropped and the branch deleted with `-d`, never `-D`: git refuses a branch holding commits found
 * nowhere else, and that refusal STANDS -- the claim then names the branch, and a person decides.
 *
 *
 *
 * @returns `left` is the record still good to adopt; `note` says what a dropped one cost
 */
export function settleGoneKept(left: KeptClaim | null, { exists, exec, primary, env, forget }: { exists: (path: string) => boolean; exec: Exec; primary: string; env: Record<string, string>; forget: () => void; }): { left: KeptClaim | null; note: string | null; } {
  if (left === null || exists(left.worktree)) return { left, note: null };
  forget();
  const deleted = exec("git", ["branch", "-d", left.branch], { cwd: primary, env });
  const branch = deleted.status === 0 ? `deleted its merged branch ${left.branch}`
    : `left the branch ${left.branch}, which git would not delete with -d (${verdictLine(deleted.output)})`;
  return { left: null, note: `DROPPED the kept record for ${left.worktree}: the tree is gone; ${branch}` };
}

/**
 * WHAT THE SPAWNER CLAIMS AND WHERE (#2470): a fresh tree at `../wt-<row>` on `agent/<slug>-<row>`, or -- when a release left one for this
 * row and it is still on disk -- THAT tree, on the branch its work is on, claimed in place with `--adopt=<the holder it was taken from>`.
 * `row-claim` still decides: an adoption of a tree stamped by anyone but that holder is refused there, and the spawn says so.
 *
 * @returns `args` are `row-claim`'s
 */
function claimTarget({ ref, order, role, launchDir, worktreesDir, left, exists }: {
        ref: RowRef; order: { title?: string; }; role: string; launchDir: string; worktreesDir: string; left: KeptClaim | null;
        exists: (path: string) => boolean;
    }): { claimed: ClaimedRow; args: string[]; } {
  const { key, number: row } = ref;
  // `wt-<key>-<n>` and `...-<key>-<n>`, the names `row-claim`'s `claimNames` writes: a claim in another tracker that named its worktree `wt-<n>`
  // is refused for sharing the first tracker's row's directory (ADR 0040, decision 2), and `--tracker` is how the claim is told whose row it is.
  const qualified = key === "" ? `${row}` : `${key}-${row}`;
  const adopting = left !== null && exists(left.worktree) ? left : null;
  const branch = adopting?.branch ?? `agent/${slugOf(order.title)}-${qualified}`;
  const claimed = { row, ...(key === "" ? {} : { key }), branch, launchDir, worktree: adopting?.worktree ?? join(worktreesDir, `wt-${qualified}`),
    ...(adopting === null ? {} : { adopted: { from: adopting.from, dirty: adopting.dirty, unpushed: adopting.unpushed, replaces: adopting.replaces } }) };
  return { claimed, args: ["claim", String(row), ...(key === "" ? [] : [`--tracker=${key}`]), `--session=${role}`, `--branch=${branch}`,
    `--worktree=${adopting?.worktree ?? `../wt-${qualified}`}`, ...(adopting === null ? [] : [`--adopt=${adopting.from}`])] };
}

/** A branch slug from a row title, or `row` when the title has no words in it. */
export function slugOf(title: string | undefined) {
  const words = String(title ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return words.slice(0, SLUG_WORDS).join("-").slice(0, SLUG_MAX_CHARS).replace(/-$/, "") || "row";
}

// --- #2470: A CLAIM TAKEN BACK, AND THE WORK KEPT
//
// THE GATE DECIDES (`claim-stall.ts`) AND THIS PERFORMS, because the parts of a release that need a pane, a process or a row are this
// file's: ending the holder's workspace (as `endFinishedSpares` ends a finished one), running `row-claim decline` as the holder, and
// leaving a record the respawn reads. THE RELEASE KEEPS THE WORK (done-when 7): `decline` alone removes the recorded worktree first and
// refuses while it is dirty, so a stalled tree with 215 uncommitted lines could neither be released nor survive a release. Here the tree
// is left in place with `--keep-worktree`, and the next instance for the row claims it IN PLACE (`spawnClaimer`, `--adopt`).

/** A tree a release left behind, and whose it was -- what the respawn's claim adopts. */
export type KeptClaim = { worktree: string, branch: string, from: string, at: number, why: string, dirty: number, unpushed: number, replaces?: boolean };
