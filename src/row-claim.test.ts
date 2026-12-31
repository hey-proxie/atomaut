/**
 * agent-org#575, a11ign/a11ign#4737: A `claim`, `dispatch`, `decline` AND `conflict` IN A DECLARED KEYED TRACKER WRITE THAT TRACKER, never the first
 * tracker's same-numbered issue.
 *
 * Before this row a claim in another tracker was refused at `trackerClaimRefusal` for lack of a write path, and the one-line fix (return `null`)
 * would have been worse than the refusal: `claimOrDispatch` and `declineRow` were never told a tracker, so the claim would have gone on to label
 * the FIRST tracker's issue of that number. So the two halves are tested together, over two repositories that BOTH hold a row 575:
 *   - the refusal: the correctly named claim, dispatch, decline and conflict are not refused; the same claim with the first tracker's
 *     `--worktree=../wt-575` (or `worker-575`) is, and an undeclared key is refused by name;
 *   - the write: `claimRow`, `dispatchRow` and `declineRow` given the tracker read, label, comment on and move the card of THE TRACKER'S issue and
 *     board, and the first tracker's issue of the same number is byte for byte what it was (the control that the claim is not merely writing everywhere);
 *   - the control: the same claim with NO tracker is the first tracker's, and asks its Status move with no tracker at all, as it always did;
 *   - the board move is the one `item-edit` on the tracker's board and no snapshot (`moveProjectStatus`'s own header says why); a tracker that
 *     declares NO board moves nothing, says `no board declared for tracker <key>`, and never falls back to the first tracker's card;
 *   - the worktree is made from the tracker's clone, and a claim that stops half-way is undone in the same call;
 *   - the wiring the CLI adds on top (`--tracker=` to the deps, `<key>#<n>` in the printed line, the clone, the conflict log's key).
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { afterEach,test } from "node:test";
import { fileURLToPath } from "node:url";

import { PROJECT_NUMBER, PROJECT_OWNER } from "./board-snapshot/board-project.ts";
import { forgetActivation } from "./plugins/active.ts";
import type { Act, ClaimAttempt, LogWriter, MoveRecord, NotOnBoardRecord, ReasonRecord, RefusalRecord,StatusMovedRecord, StatusReasonRecord } from "./row-claim.types.ts";
import { latestCheckFor, recordCheck, recordConflict } from "./row-claim/claim-refusal-and-check-logs.ts";
import { type Tracker } from "./row-claim/claim-runners-and-vocabulary.types.ts";
import { labelSetForClaim } from "./row-claim/claim-writes/claim-decision-and-label-writes.ts";
import { moveProjectStatus, NO_BOARD_DECLARED } from "./row-claim/claim-writes/claim-project-status.ts";
import { declineRow } from "./row-claim/claim-writes/claim-release-and-decline.ts";
import { claimRecordComment } from "./row-claim/claim-writes/claim-release-and-decline/release-record.ts";
import { claimRow } from "./row-claim/claim-writes/label-claim.ts";
import { git,withTwoCheckouts } from "./row-claim/claim-writes/row-claim.test.support.ts";
import { claimWithWorktree } from "./row-claim/claim-writes/worktree-claim.ts";
import { claimLineFor } from "./row-claim/command/claim-cli-arguments.ts";
import { trackerClaimRefusal } from "./row-claim/held-row/claim-instance-state.ts";
import { BODY,CLAIM_DEPS, fakeGithub, FIRST_REPO, heldKeyedRow, noGh, ROW, SECOND_BOARD, SECOND_REPO, SESSION, TRACKER, TWO_TRACKERS } from "./row-claim/two-tracker-fake.ts";
import { claimCloneFor } from "./row-claim/worktree/claim-worktree-creation.ts";

const here = dirname(fileURLToPath(import.meta.url));

test("POSITIVE: a claim and a decline in a declared keyed tracker, named as ADR 0040 decision 2 names them, are not refused", () => {
  assert.equal(trackerClaimRefusal({ mode: "claim", key: "agent-org", number: ROW, session: SESSION, worktree: "../wt-agent-org-575" }, TWO_TRACKERS), null);
  assert.equal(trackerClaimRefusal({ mode: "claim", key: "agent-org", number: ROW, session: SESSION, worktree: "/home/agent/repos/wt-agent-org-575/" }, TWO_TRACKERS), null,
    "a trailing slash and an absolute path name the same directory");
  assert.equal(trackerClaimRefusal({ mode: "decline", key: "agent-org", number: ROW, session: SESSION }, TWO_TRACKERS), null);
  assert.equal(trackerClaimRefusal({ mode: "dispatch", key: "agent-org", number: ROW, session: SESSION }, TWO_TRACKERS), null, "a dispatch is the same write without `started`");
  assert.equal(trackerClaimRefusal({ mode: "conflict", key: "agent-org", number: ROW }, TWO_TRACKERS), null, "a conflict is logged under the tracker's key");
});

test("NEGATIVE CONTROLS: the first tracker's names and an undeclared key are still refused, each for its own reason, in every mode", () => {
  const worktree = trackerClaimRefusal({ mode: "claim", key: "agent-org", number: ROW, session: SESSION, worktree: "../wt-575" }, TWO_TRACKERS) ?? "";
  assert.match(worktree, /names its worktree `wt-agent-org-575`, not `\.\.\/wt-575`/, "`--worktree=../wt-575` is the first tracker's row 575's directory");
  const session = trackerClaimRefusal({ mode: "claim", key: "agent-org", number: ROW, session: "worker-575", worktree: "../wt-agent-org-575" }, TWO_TRACKERS) ?? "";
  assert.match(session, /`worker-575` is the name of the session that holds the FIRST tracker's row 575/);
  const undeclared = trackerClaimRefusal({ mode: "claim", key: "nope", number: ROW, session: "worker-nope-575", worktree: "../wt-nope-575" }, TWO_TRACKERS) ?? "";
  assert.match(undeclared, /no tracker with key `nope`/, "refused by name, listing what IS declared");
  assert.match(trackerClaimRefusal({ mode: "decline", key: "nope", number: ROW, session: "worker-nope-575" }, TWO_TRACKERS) ?? "", /no tracker with key `nope`/);
  for (const mode of ["dispatch", "claim", "decline", "conflict"] as const) {
    assert.match(trackerClaimRefusal({ mode, key: "agent-org", number: ROW, session: "worker-575" }, TWO_TRACKERS) ?? "", /`worker-575` is the name of the session that holds the FIRST/, mode);
    assert.match(trackerClaimRefusal({ mode, key: "nope", number: ROW }, TWO_TRACKERS) ?? "", /no tracker with key `nope`/, mode);
  }
  assert.doesNotMatch(trackerClaimRefusal({ mode: "claim", key: "agent-org", number: ROW, session: "worker-575" }, TWO_TRACKERS) ?? "", /not built for a second tracker/,
    "and the stale \"not built yet\" reason is gone, never given for a name that is right");
});

test("the first tracker's claim is never refused for its names -- every claim written before this row is the same claim", () => {
  for (const mode of ["claim", "dispatch", "decline", "conflict"] as const) {
    assert.equal(trackerClaimRefusal({ mode, key: "", number: ROW, session: "worker-575", worktree: "../wt-575" }, TWO_TRACKERS), null, mode);
  }
});

afterEach(() => forgetActivation());

test("PRECONDITION: the two trackers really are two repositories and two boards, so every assertion below can tell them apart", () => {
  assert.notEqual(FIRST_REPO, SECOND_REPO);
  assert.notEqual(PROJECT_NUMBER, SECOND_BOARD);
});

test("`decline` in a keyed tracker releases THAT tracker's issue -- labels, release record and the card back to Ready -- and not the first's", () => {
  const record = claimRecordComment({ session: SESSION, branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575" });
  const gh = fakeGithub({ first: ["in-progress", "started", "session:worker-575"], second: ["in-progress", "started", "was-ready", `session:${SESSION}`] });
  gh.second().say(record);
  const result = declineRow(ROW, SESSION, { run: noGh as never, tracker: TRACKER, keepWorktree: true });
  assert.deepEqual(result, { declined: true, restoredReady: true, blocked: false, closed: false, statusMoved: true });

  assert.deepEqual(gh.second().labels, ["ready"], "the tracker's row is back to `ready` and carries no claim");
  assert.deepEqual(gh.first().labels, ["in-progress", "started", "session:worker-575"], "the first tracker's row 575 -- another session's claim -- is untouched");
  assert.deepEqual(gh.writes.filter((call) => call.repo !== SECOND_REPO), []);
  assert.equal(gh.second().comments.length, 2, "a release record was posted under the claim record, in the tracker's repository");
  assert.match(gh.second().comments[1], /released by/);
  assert.deepEqual(gh.moves, [{ owner: PROJECT_OWNER, projectNumber: SECOND_BOARD, url: `https://github.com/${SECOND_REPO}/issues/${ROW}`, status: "Ready" }]);
});

test("a decline in a keyed tracker by a session that does not hold THAT tracker's row is refused, though it holds the first tracker's row of that number", () => {
  const gh = fakeGithub({ first: ["in-progress", "started", "session:worker-575"], second: ["in-progress", "started", `session:${SESSION}`] });
  const result = declineRow(ROW, "worker-575", { run: noGh as never, tracker: TRACKER });
  assert.equal(result.declined, false);
  assert.match((result as ReasonRecord).reason, new RegExp(`held by ${SESSION}, not worker-575`));
  assert.deepEqual(gh.writes, []);
});

test("CONTROL: a decline with NO tracker releases the first tracker's issue and moves its card with no tracker named", () => {
  const gh = fakeGithub({ first: ["in-progress", "started", "was-ready", "session:worker-575"], second: ["in-progress", "session:worker-agent-org-575"] });
  const moves: object[] = [];
  const result = declineRow(ROW, "worker-575", { run: noGh as never, moveStatus: (_n: number, status: string, options: object = {}) => { moves.push({ status, opts: options }); return { moved: true as const }; } });
  assert.equal(result.declined, true);
  assert.deepEqual(gh.first().labels, ["ready"]);
  assert.deepEqual(gh.second().labels, ["in-progress", "session:worker-agent-org-575"]);
  assert.equal("tracker" in ((moves[0] as MoveRecord).opts), false);
});

test("agent-org#1568: a claim of a `backlog` row leaves exactly `in-progress` as its state, and keeps the lane and fleet labels it holds", () => {
  assert.deepEqual(labelSetForClaim(["backlog", "lane:orchestrator"], ["in-progress", "started"]), ["lane:orchestrator", "in-progress", "started"]);
  assert.deepEqual(labelSetForClaim(["ready", "fleet-gated", "lane:orchestrator"], ["in-progress"]), ["fleet-gated", "lane:orchestrator", "in-progress"],
    "CONTROL: a `ready` row still drops `ready`, and labels that are not a state are kept");
});

test("agent-org#1568: a release of a row claimed from `backlog` puts `backlog` back and leaves no `in-progress`", () => {
  const gh = heldKeyedRow({ first: ["ready"], second: ["in-progress", "started", `session:${SESSION}`] });
  const result = declineRow(ROW, SESSION, { run: noGh as never, tracker: TRACKER, keepWorktree: true });
  assert.deepEqual(result, { declined: true, restoredReady: false, blocked: false, closed: false, statusMoved: true });
  assert.deepEqual(gh.second().labels, ["backlog"], "the released row is back in `backlog` and holds no claim");
  assert.deepEqual(gh.first().labels, ["ready"], "the first tracker's row 575 is untouched");
});

test("`moveProjectStatus` for a tracker on another board is one Status move on THAT board with no snapshot; for the first board it is the snapshot's, as before", () => {
  const gh = fakeGithub();
  let snapshots = 0;
  const snapshot = ((act: Act<unknown>) => { snapshots += 1; return act(); }) as never;
  const moved = moveProjectStatus(ROW, "In progress", { snapshot, tracker: TRACKER, log: () => {} });
  assert.deepEqual(moved, { moved: true });
  assert.equal(snapshots, 0, "no snapshot is taken for another tracker's board");
  assert.deepEqual(gh.moves, [{ owner: PROJECT_OWNER, projectNumber: SECOND_BOARD, url: `https://github.com/${SECOND_REPO}/issues/${ROW}`, status: "In progress" }]);

  gh.moves.length = 0;
  moveProjectStatus(ROW, "In progress", { snapshot, log: () => {} });
  assert.equal(snapshots, 1, "CONTROL: with no tracker, the first board's snapshot guards the move as it always did");
  assert.deepEqual(gh.moves, [{ owner: PROJECT_OWNER, projectNumber: PROJECT_NUMBER, url: `https://github.com/${FIRST_REPO}/issues/${ROW}`, status: "In progress" }]);

  gh.moves.length = 0;
  const first = { key: "", repo: FIRST_REPO, board: { owner: PROJECT_OWNER, number: PROJECT_NUMBER } };
  moveProjectStatus(ROW, "Ready", { snapshot, tracker: first, log: () => {} });
  assert.equal(snapshots, 2, "a tracker that IS the first board keeps the snapshot");
});

test("a failed move on a keyed tracker's board is reported as the half-applied claim it is, never folded into success", () => {
  const gh = fakeGithub();
  gh.world.failures.set("setProjectStatus", new Error("HTTP 502"));
  const moved = moveProjectStatus(ROW, "In progress", { tracker: TRACKER, log: () => {} });
  assert.equal(moved.moved, false);
  assert.match((moved as ReasonRecord).reason, /could not move #575's Status to "In progress" -- HTTP 502/);
});

test("the printed line names a keyed row `<key>#<n>` as `check` does, and the first tracker's line is the line it always was", () => {
  assert.equal(claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { key: "agent-org" }), `STARTED -- agent-org#575 is now in-progress / session:${SESSION} / started`);
  assert.equal(claimLineFor("claim", { issueNumber: ROW, mySession: "worker-575" }, {}), "STARTED -- #575 is now in-progress / session:worker-575 / started");
});

test("THE WIRING: `--tracker=` reaches the write through `claimOrDispatch` and `runDecline`, and only a non-empty key adds a tracker to a call", () => {
  const source = ["row-claim/row-claim-program.ts", "row-claim/command/claim-cli-commands.ts"].map((file) => readFileSync(resolve(here, file), "utf8")).join("\n");
  const between = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
  const claim = between("function claimOrDispatch(", "\n/**");
  assert.match(claim, /\.\.\.\(tracker && \{ tracker \}\)/, "the claim's deps carry the tracker only when there is one");
  assert.match(between("function runDispatchOrClaim(", "\n/**"), /tracker: trackerOfKey\(key\)/);
  assert.match(between("function runDecline(", "\n/**"), /declineRow\(issueNumber, mySession, \{[^}]*\.\.\.\(tracker && \{ tracker \}\)/);
  assert.match(between("function trackerOfKey(", "\n}\n"), /if \(key === ""\) return undefined/, "the empty key is no tracker, so a first-tracker call is unchanged");
  assert.match(between("function runDispatchOrClaim(", "\n/**"), /claimCloneFor\(key, \{ branch, worktree \}\)[\s\S]*clone: cloned\.clone/);
  assert.match(claim, /claimWithWorktree\(issueNumber, mySession, \{[^}]*claimDeps[^}]*\.\.\.\(clone !== undefined && \{ clone \}\)/);
  assert.match(between("function runDeclineOrConflict(", "\n/**"), /runConflict\(issueNumber, rest, trackerKeyOf\(rest\)\)/);
});

test("a tracker that declares NO board is claimed with its labels alone: no `gh project` call, the note says so, and the FIRST tracker's card is never moved", () => {
  const gh = fakeGithub();
  const noBoard = { key: "agent-org", repo: SECOND_REPO } as Tracker;
  const said: string[] = [];
  const result = claimRow(ROW, SESSION, { tracker: noBoard, ...CLAIM_DEPS,
    moveStatus: (n: number, status: string, options?: object) => moveProjectStatus(n, status, { ...options, log: (line) => { said.push(line); } }) });
  assert.equal(result.claimed, true, "the labels are the claim, and they landed");
  assert.equal((result as StatusMovedRecord).statusMoved, false);
  assert.equal((result as NotOnBoardRecord).notOnBoard, true, "a known, permitted gap: the CLI exits clean on it");
  assert.match((result as StatusReasonRecord).statusReason, new RegExp(`^${NO_BOARD_DECLARED} \`agent-org\``));
  assert.ok(gh.second().labels.includes("in-progress") && gh.second().labels.includes(`session:${SESSION}`));
  assert.deepEqual(gh.moves, [], "no board call of any kind, so no board of the first tracker's either");
  assert.deepEqual(gh.first().labels, ["ready"]);
  assert.ok(said.some((line) => new RegExp(NO_BOARD_DECLARED).test(line)), "and it is said aloud, not only returned");
});

test("the conflict log keeps a keyed row's `check` and `conflict` under the tracker's key, so row 575 of two trackers is two rows -- and the first tracker's line is the line it was", () => {
  withLogFile((log) => {
    recordCheck(log, { issueNumber: ROW, claimed: false, started: false, sessions: [], reachability: null });
    recordCheck(log, { issueNumber: ROW, tracker: "agent-org", claimed: true, started: true, sessions: [SESSION], reachability: null });
    assert.deepEqual(latestCheckFor(log, ROW, "agent-org")?.sessions, [SESSION], "the keyed row's own verdict");
    assert.deepEqual(latestCheckFor(log, ROW)?.sessions, [], "CONTROL: the first tracker's row of that number reads the first tracker's verdict");
    assert.equal(latestCheckFor(log, ROW, "other"), null, "a tracker nothing was checked in has none");
    recordConflict(log, { issueNumber: ROW, tracker: "agent-org", recordedVerdict: latestCheckFor(log, ROW, "agent-org"), found: "x" });
    recordConflict(log, { issueNumber: ROW, recordedVerdict: null, found: "y" });
    const lines = readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(lines[2].tracker, "agent-org");
    assert.equal("tracker" in lines[3], false, "the first tracker's conflict line carries no tracker key, as before");
  });
});

const cloneOf = (key: string) => (key === "agent-org" ? { clone: "/home/agent/repos/agent-org" } : { refusal: `/host.json declares no absolute \`clones.${key}\` path` });

function errorFrom(run: ClaimAttempt): Error | null {
  try {
    run();
    return null;
  } catch (error) {
    return error as Error;
  }
}

function withPostFailureCleared(gh: ReturnType<typeof fakeGithub>, run: Act<unknown>): unknown {
  try {
    return run();
  } finally {
    gh.world.failures.delete("postRowComment");
  }
}

function withLogFile(run: LogWriter): void {
  const directory = mkdtempSync(resolve(tmpdir(), "row-claim-log-"));
  const log = resolve(directory, "log.jsonl");
  try {
    run(log);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("`claimCloneFor`: a keyed claim that makes a tree needs `clones.<key>` and is REFUSED BEFORE ANY WRITE without it; the first tracker and a tree-less claim need none", () => {
  assert.deepEqual(claimCloneFor("agent-org", { branch: "b", worktree: "../wt-agent-org-575" }, { cloneOf }), { clone: "/home/agent/repos/agent-org" });
  const none = claimCloneFor("lab", { branch: "b", worktree: "../wt-lab-1" }, { cloneOf }) as RefusalRecord;
  assert.match(none.refusal, /clones\.lab/);
  assert.match(none.refusal, /Nothing was written/);
  assert.equal(claimCloneFor("", { branch: "b", worktree: "../wt-575" }, { cloneOf }), "own checkout", "the first tracker keeps the process's own checkout");
  assert.equal(claimCloneFor("agent-org", {}, { cloneOf }), "own checkout", "a claim that creates no worktree has no clone to name");
});

test("a keyed claim that throws AFTER its labels landed is undone in the same call: the labels taken back, the tree and branch removed, and the error says so", () => {
  withTwoCheckouts((fx) => {
    const gh = fakeGithub();
    const run = (command: string, arguments_: string[]) => (command === "git" ? git(fx.keyed, ...arguments_.filter((a, at) => !(a === "-C" || arguments_[at - 1] === "-C"))) : noGh(command));
    const claim = ((issueNumber: number, mySession: string, dependencies: object) => {
      gh.world.failures.set("postRowComment", new Error("HTTP 502 posting the claim record"));
      return withPostFailureCleared(gh, () => claimRow(issueNumber, mySession, { ...dependencies, ...CLAIM_DEPS } as never));
    }) as never;
    const thrown = errorFrom(() => {
      claimWithWorktree(ROW, SESSION, { branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575", run, claim, stamp: () => {},
        claimDeps: { tracker: TRACKER }, clone: fx.keyed });
    });
    assert.ok(thrown, "the failure is still raised");
    assert.match(thrown.message, /HTTP 502 posting the claim record/, "the original failure is kept");
    assert.match(thrown.message, /UNDONE IN THE SAME CALL/);
    assert.match(thrown.message, new RegExp(`labels in ${SECOND_REPO} were taken back`));
    assert.match(thrown.message, /it had just created were removed/);
    assert.deepEqual(gh.second().labels, ["ready"], "the tracker's row is `ready` again");
    assert.deepEqual(gh.first().labels, ["ready"], "and the first tracker's was never touched");
    assert.equal(git(fx.keyed, "branch", "--list", "agent/x-agent-org-575").trim(), "", "the branch is gone");
    assert.doesNotMatch(git(fx.keyed, "worktree", "list", "--porcelain"), /wt-agent-org-575/, "and so is the tree");
  });
});

/**
 * The fake, with the referenced item #1055 of the tracker's repository in `state`.
 * @param state whether the referenced item #1055 is open or closed
 * @param seed the labels and bodies the two rows start with, as `fakeGithub` takes them
 */
const withReferenced = (state: "open" | "closed", seed: Parameters<typeof fakeGithub>[0]) => fakeGithub({ ...seed, referenced: state });

const WAITING_BODY = `${BODY}\nWaiting-for: merged #1055\n`;

test("#1281: a claim on a row whose `Waiting-for:` is unmet is refused before any write, and accepted once the wait is true", () => {
  const open = withReferenced("open", { second: ["ready"], bodies: { second: WAITING_BODY } });
  const refused = claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS });
  assert.equal(refused.claimed, false);
  assert.match((refused as ReasonRecord).reason, /Waiting-for: merged #1055/);
  assert.deepEqual(open.writes, [], "nothing was written");
  assert.deepEqual(open.second().labels, ["ready"]);

  withReferenced("closed", { second: ["ready"], bodies: { second: WAITING_BODY } });
  assert.deepEqual(claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS }), { claimed: true, statusMoved: true });
  const none = withReferenced("open", { second: ["ready"] });
  assert.deepEqual(claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS }), { claimed: true, statusMoved: true }, "no line, no refusal");
  assert.deepEqual(none.first().labels, ["ready"]);
});

test("#1281: a row the gate released on its unmet wait (no claim labels left) is refused its re-claim by the same holder", () => {
  const gh = withReferenced("open", { second: ["ready", "was-ready"], bodies: { second: WAITING_BODY } });
  gh.second().say(claimRecordComment({ session: SESSION, branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575", released: true }));
  const result = claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS });
  assert.equal(result.claimed, false);
  assert.deepEqual(gh.writes, []);
});
