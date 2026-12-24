// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows hold the pair of repositories in memory, and `git` runs in scratch repositories; nothing reaches `gh` or the network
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
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { forgetActivation } from "./plugins/active.ts";
import { PROJECT_NUMBER, PROJECT_OWNER } from "./board/board-snapshot.ts";
import { CLAIM_RECORD_MARKER } from "./claims/claim-labels.ts";
import {
  NO_BOARD_DECLARED, claimCloneFor, claimLineFor, claimRecordComment, claimRow, claimWithWorktree, declineRow, dispatchRow, latestCheckFor,
  moveProjectStatus, recordCheck, recordConflict, trackerClaimRefusal, labelSetForClaim, type Tracker,
} from "./row-claim.ts";
import {
  BODY, CLAIM_DEPS, FIRST_REPO, ROW, SECOND_BOARD, SECOND_REPO, SESSION, TRACKER, TWO_TRACKERS, fakeGithub, heldKeyedRow, noGh,
} from "./row-claim/two-tracker-fake.ts";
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

test("`claim` in a keyed tracker labels THAT tracker's issue, comments there and moves ITS card -- and the first tracker's issue 575 is untouched", () => {
  const gh = fakeGithub();
  const result = claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS, branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575" });
  assert.deepEqual(result, { claimed: true, statusMoved: true });

  const held = gh.second().labels;
  for (const label of ["in-progress", `session:${SESSION}`, "started"]) assert.ok(held.includes(label), `the tracker's row carries ${label}: ${held.join(", ")}`);
  assert.ok(!held.includes("ready"), "and no longer `ready`");
  assert.deepEqual(gh.first().labels, ["ready"], "the first tracker's issue of the same number is exactly what it was");
  assert.deepEqual(gh.first().comments, []);

  assert.deepEqual(gh.writes.filter((call) => call.repo !== SECOND_REPO), [], "no write of any kind named the first tracker's repository");
  assert.deepEqual(gh.writes.filter((call) => call.op === "setRowLabels"), [{ op: "setRowLabels", repo: SECOND_REPO }], "the labels are ONE set, on the tracker's issue");
  assert.deepEqual(gh.world.labelsCreated, ["in-progress", `session:${SESSION}`, "started", "was-ready"],
    "the claim creates the labels the tracker's repository does not have yet, so no vocabulary declaration is needed for them");
  const comments = gh.second().comments;
  assert.equal(comments.length, 1);
  assert.match(comments[0], new RegExp(CLAIM_RECORD_MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(comments[0], /agent\/x-agent-org-575/);

  assert.deepEqual(gh.moves, [{ owner: PROJECT_OWNER, projectNumber: SECOND_BOARD, url: `https://github.com/${SECOND_REPO}/issues/${ROW}`, status: "In progress" }],
    "ONE Status move, on the tracker's board, for the tracker's issue");
});

test("every read the keyed claim makes about the ROW goes to the tracker's repository too", () => {
  const gh = fakeGithub();
  claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS });
  const rowCalls = [...gh.reads, ...gh.writes];
  assert.ok(rowCalls.length >= 6, `the claim read the row's labels, body and edge and wrote its labels: ${rowCalls.length} calls`);
  assert.deepEqual([...new Set(rowCalls.map((call) => call.repo))], [SECOND_REPO]);
});

test("CONTROL: the same claim with NO tracker is the first tracker's -- its issue is labelled, the tracker's is not, and the Status move names no tracker", () => {
  const gh = fakeGithub();
  const moves: object[] = [];
  const result = claimRow(ROW, "worker-575", { ...CLAIM_DEPS, moveStatus: (_n: number, status: string, opts?: object) => { moves.push({ status, opts: opts ?? {} }); return { moved: true as const }; } });
  assert.equal(result.claimed, true);
  assert.ok(gh.first().labels.includes("in-progress") && gh.first().labels.includes("session:worker-575"));
  assert.deepEqual(gh.second().labels, ["ready"], "the other tracker's same-numbered issue is untouched");
  assert.equal(moves.length, 1);
  assert.equal("tracker" in ((moves[0] as { opts: object }).opts), false, "a first-tracker claim asks moveStatus exactly what it always asked");
});

test("a keyed tracker whose row cannot be read is NOT read as the first tracker's: the claim throws naming the repository and writes nothing", () => {
  const gh = fakeGithub();
  gh.forget(`${SECOND_REPO}#${ROW}`);
  assert.throws(() => claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS }), new RegExp(`could not read issue #${ROW} from ${SECOND_REPO}`));
  assert.deepEqual(gh.writes, [], "nothing was written anywhere");
  assert.deepEqual(gh.first().labels, ["ready"], "least of all to the first tracker's row of that number");
});

test("a keyed tracker's row already held by another session is refused, from THAT tracker's labels", () => {
  const gh = fakeGithub({ first: ["ready"], second: ["in-progress", "started", "session:worker-agent-org-9"] });
  const result = claimRow(ROW, SESSION, { tracker: TRACKER, ...CLAIM_DEPS });
  assert.equal(result.claimed, false);
  assert.deepEqual(gh.writes, [], "refused before any write");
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
  assert.match((result as { reason: string }).reason, new RegExp(`held by ${SESSION}, not worker-575`));
  assert.deepEqual(gh.writes, []);
});

test("CONTROL: a decline with NO tracker releases the first tracker's issue and moves its card with no tracker named", () => {
  const gh = fakeGithub({ first: ["in-progress", "started", "was-ready", "session:worker-575"], second: ["in-progress", "session:worker-agent-org-575"] });
  const moves: object[] = [];
  const result = declineRow(ROW, "worker-575", { run: noGh as never, moveStatus: (_n: number, status: string, opts?: object) => { moves.push({ status, opts: opts ?? {} }); return { moved: true as const }; } });
  assert.equal(result.declined, true);
  assert.deepEqual(gh.first().labels, ["ready"]);
  assert.deepEqual(gh.second().labels, ["in-progress", "session:worker-agent-org-575"]);
  assert.equal("tracker" in ((moves[0] as { opts: object }).opts), false);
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
  const snapshot = ((act: () => unknown) => { snapshots += 1; return act(); }) as never;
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
  assert.match((moved as { reason: string }).reason, /could not move #575's Status to "In progress" -- HTTP 502/);
});

test("the printed line names a keyed row `<key>#<n>` as `check` does, and the first tracker's line is the line it always was", () => {
  assert.equal(claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { key: "agent-org" }), `STARTED -- agent-org#575 is now in-progress / session:${SESSION} / started`);
  assert.equal(claimLineFor("claim", { issueNumber: ROW, mySession: "worker-575" }, {}), "STARTED -- #575 is now in-progress / session:worker-575 / started");
});

test("THE WIRING: `--tracker=` reaches the write through `claimOrDispatch` and `runDecline`, and only a non-empty key adds a tracker to a call", () => {
  const source = ["row-claim.ts", "row-claim/claim-cli-commands.ts"].map((file) => readFileSync(resolve(here, file), "utf8")).join("\n");
  const between = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
  const claim = between("function claimOrDispatch(", "\n/**");
  assert.match(claim, /\.\.\.\(tracker \? \{ tracker \} : \{\}\)/, "the claim's deps carry the tracker only when there is one");
  assert.match(between("function runDispatchOrClaim(", "\n/**"), /tracker: trackerOfKey\(key\)/);
  assert.match(between("function runDecline(", "\n/**"), /declineRow\(issueNumber, mySession, \{[^}]*\.\.\.\(tracker \? \{ tracker \} : \{\}\)/);
  assert.match(between("function trackerOfKey(", "\n}\n"), /if \(key === ""\) return undefined/, "the empty key is no tracker, so a first-tracker call is unchanged");
  assert.match(between("function runDispatchOrClaim(", "\n/**"), /claimCloneFor\(key, \{ branch, worktree \}\)[\s\S]*clone: cloned\.clone/);
  assert.match(claim, /claimWithWorktree\(issueNumber, mySession, \{[^}]*claimDeps[^}]*\.\.\.\(clone === undefined \? \{\} : \{ clone \}\)/);
  assert.match(between("function runDeclineOrConflict(", "\n/**"), /runConflict\(issueNumber, rest, trackerKeyOf\(rest\)\)/);
});

test("`dispatch` in a keyed tracker writes `in-progress` and `session:` on THAT tracker's issue and not `started`; the first tracker's issue is untouched", () => {
  const gh = fakeGithub();
  const result = dispatchRow(ROW, SESSION, { run: noGh as never, tracker: TRACKER, moveStatus: () => ({ moved: true as const }) });
  assert.equal(result.claimed, true);
  assert.deepEqual([...gh.second().labels].sort(), ["in-progress", `session:${SESSION}`, "was-ready"].sort(), "dispatched, not started");
  assert.deepEqual(gh.first().labels, ["ready"]);
  assert.deepEqual(gh.writes.filter((call) => call.repo !== SECOND_REPO), [], "no write named the first tracker's repository");
});

test("a tracker that declares NO board is claimed with its labels alone: no `gh project` call, the note says so, and the FIRST tracker's card is never moved", () => {
  const gh = fakeGithub();
  const noBoard = { key: "agent-org", repo: SECOND_REPO } as Tracker;
  const said: string[] = [];
  const result = claimRow(ROW, SESSION, { tracker: noBoard, ...CLAIM_DEPS,
    moveStatus: (n: number, status: string, opts?: object) => moveProjectStatus(n, status, { ...(opts ?? {}), log: (line) => said.push(line) }) });
  assert.equal(result.claimed, true, "the labels are the claim, and they landed");
  assert.equal((result as { statusMoved: boolean }).statusMoved, false);
  assert.equal((result as { notOnBoard: boolean }).notOnBoard, true, "a known, permitted gap: the CLI exits clean on it");
  assert.match((result as { statusReason: string }).statusReason, new RegExp(`^${NO_BOARD_DECLARED} \`agent-org\``));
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

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] });

function withTwoCheckouts(run: (fx: ReturnType<typeof twoCheckouts>) => void): void {
  const fx = twoCheckouts();
  try {
    run(fx);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
}

/**
 * Two repositories, each with its own bare origin holding `main`: the keyed one (`agent-org`) and the first tracker's checkout the process runs in.
 * The first tracker's origin holds a branch ending `-575` of another repository's row, which the row-branch rule must not read as this row's.
 */
function twoCheckouts() {
  const dir = mkdtempSync(resolve(tmpdir(), "row-claim-clone-"));
  const make = (name: string, extraBranch?: string) => {
    const origin = resolve(dir, `${name}-origin.git`);
    const checkout = resolve(dir, name);
    git(dir, "init", "--quiet", "--bare", "--initial-branch=main", origin);
    git(dir, "clone", "--quiet", origin, checkout);
    for (const [key, value] of [["user.name", "probe"], ["user.email", "probe@example.invalid"], ["commit.gpgsign", "false"], ["gc.auto", "0"]]) git(checkout, "config", key, value);
    writeFileSync(resolve(checkout, "f.txt"), `${name}\n`);
    git(checkout, "add", "f.txt");
    git(checkout, "commit", "--quiet", "-m", name);
    git(checkout, "push", "--quiet", "origin", "main");
    if (extraBranch) git(checkout, "push", "--quiet", "origin", `main:refs/heads/${extraBranch}`);
    return checkout;
  };
  return { dir, keyed: make("agent-org"), primary: make("a11y-witness", "agent/someone-elses-575") };
}

function errorFrom(run: () => void): Error | null {
  try {
    run();
    return null;
  } catch (error) {
    return error as Error;
  }
}

function withPostFailureCleared(gh: ReturnType<typeof fakeGithub>, run: () => unknown): unknown {
  try {
    return run();
  } finally {
    gh.world.failures.delete("postRowComment");
  }
}

function withLogFile(run: (log: string) => void): void {
  const dir = mkdtempSync(resolve(tmpdir(), "row-claim-log-"));
  const log = resolve(dir, "log.jsonl");
  try {
    run(log);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a keyed claim's worktree is made FROM THE TRACKER'S CLONE, not from the directory the process runs in, and #2014's row-branch rule asks THAT origin", () => {
  withTwoCheckouts((fx) => {
    const inPrimary = (cmd: string, args: string[]) => {
      if (cmd !== "git") throw new Error(`no ${cmd} here`);
      return execFileSync("git", args, { cwd: fx.primary, encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] });
    };
    const claim = ((_n: number, _s: string, deps: { worktree?: string }) => ({ claimed: true, statusMoved: true, seen: deps.worktree })) as never;
    const stamp = () => {};

    const control = claimWithWorktree(ROW, SESSION, { branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575", run: inPrimary, claim, stamp,
      exists: () => false });
    assert.equal(control.claimed, false);
    assert.match((control as { reason: string }).reason, /origin already holds a branch for row #?575|someone-elses-575/, "the control is refused by the OTHER repository's branch");

    const tree = resolve(fx.dir, "wt-agent-org-575");
    const result = claimWithWorktree(ROW, SESSION, { branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575", run: inPrimary, claim, stamp,
      claimDeps: { tracker: TRACKER }, clone: fx.keyed });
    assert.equal(result.claimed, true, `the keyed claim is not refused by the first tracker's branch: ${JSON.stringify(result)}`);
    assert.equal((result as { seen?: string }).seen, tree, "the claim is handed (and records) the absolute path the tree was made at");
    assert.match(git(fx.keyed, "worktree", "list", "--porcelain"), new RegExp(`worktree ${tree}\\n`), "the tree is a worktree of the KEYED clone");
    assert.match(git(fx.keyed, "branch", "--list", "agent/x-agent-org-575"), /agent\/x-agent-org-575/);
    assert.doesNotMatch(git(fx.primary, "worktree", "list", "--porcelain"), /wt-agent-org-575/, "and not of the checkout the process ran in");
    assert.equal(git(fx.primary, "branch", "--list", "agent/x-agent-org-575").trim(), "", "whose branch list never saw the name");
  });
});

test("`claimCloneFor`: a keyed claim that makes a tree needs `clones.<key>` and is REFUSED BEFORE ANY WRITE without it; the first tracker and a tree-less claim need none", () => {
  const cloneOf = (key: string) => (key === "agent-org" ? { clone: "/home/agent/repos/agent-org" } : { refusal: `/host.json declares no absolute \`clones.${key}\` path` });
  assert.deepEqual(claimCloneFor("agent-org", { branch: "b", worktree: "../wt-agent-org-575" }, { cloneOf }), { clone: "/home/agent/repos/agent-org" });
  const none = claimCloneFor("lab", { branch: "b", worktree: "../wt-lab-1" }, { cloneOf }) as { refusal: string };
  assert.match(none.refusal, /clones\.lab/);
  assert.match(none.refusal, /Nothing was written/);
  assert.equal(claimCloneFor("", { branch: "b", worktree: "../wt-575" }, { cloneOf }), null, "the first tracker keeps the process's own checkout");
  assert.equal(claimCloneFor("agent-org", {}, { cloneOf }), null, "a claim that creates no worktree has no clone to name");
});

test("a keyed claim that throws AFTER its labels landed is undone in the same call: the labels taken back, the tree and branch removed, and the error says so", () => {
  withTwoCheckouts((fx) => {
    const gh = fakeGithub();
    const run = (cmd: string, args: string[]) => (cmd === "git" ? git(fx.keyed, ...args.filter((a, at) => !(a === "-C" || args[at - 1] === "-C"))) : noGh(cmd));
    const claim = ((issueNumber: number, mySession: string, deps: object) => {
      gh.world.failures.set("postRowComment", new Error("HTTP 502 posting the claim record"));
      return withPostFailureCleared(gh, () => claimRow(issueNumber, mySession, { ...deps, ...CLAIM_DEPS } as never));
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

test("CONTROL: the first tracker's claim that throws leaves what it made for `decline`, exactly as before -- the rollback is the keyed claim's alone", () => {
  withTwoCheckouts((fx) => {
    const run = (cmd: string, args: string[]) => git(fx.keyed, ...(cmd === "git" ? args : []));
    const claim = (() => { throw Object.assign(new Error("boom"), { landed: ["labels"] }); }) as never;
    assert.throws(() => claimWithWorktree(ROW, "worker-575", { branch: "agent/x-575", worktree: resolve(fx.dir, "wt-575"), run: run as never, claim, stamp: () => {} }),
      (error: Error) => /boom/.test(error.message) && !/UNDONE/.test(error.message));
    assert.match(git(fx.keyed, "worktree", "list", "--porcelain"), /wt-575/, "the tree is still there");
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
  assert.match((refused as { reason: string }).reason, /Waiting-for: merged #1055/);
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
