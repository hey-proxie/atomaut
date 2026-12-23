// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tracker here is the fake code host, and the only `gh` is a stub on PATH for the process cases (the first-wave read, the CLI); nothing imported reaches the real one
/**
 * #2324: the standing engineers are DRAINED, and a spawn is only made for a row that would pass the claim
 * (`ceo`, #1950 rulings b and d). Its own file, and not a block in `wake.test.ts`, for #2280's reason (and as
 * #2323's `wake-spare-teardown.test.ts` did): that file reaches `route`, which reaches `gh`, so the token-less
 * acceptance job refused it and verified nothing. Every fact read here -- herdr, GitHub (the fake code host's rows), the two ledgers -- is
 * injected, seeded or stubbed on PATH, so the row's Acceptance is a command the job can RUN.
 */
/**
 * Every reader resolves its project from `$ATOMAUT_HOST` at import, and without it the layout answers a11ign's live checkout, so the host file is set FIRST and the tool is imported AFTER it, dynamically.
 * `wake.ts` stops offering the standing three new rows, but an engineer that finishes a row and claims the next one itself keeps the history the design exists to drop, so `claimRow` refuses a drained role too.
 * The fact arrives as `drained`, what `activeDrain` returns, so the rule cannot disagree with the router about whether the drain is in force.
 */
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync, chmodSync, readdirSync, cpSync } from "node:fs";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { startedPanes } from "./started-pane.ts";

const FIXTURE_DIR = mkdtempSync(join(tmpdir(), "wake-drain-roster-"));
after(() => rmSync(FIXTURE_DIR, { recursive: true, force: true }));
afterEach(() => forgetActivation());
/**
 * A verdict that moves when a11ign merges is not a verdict about this tool (agent-org #77 and #79), so the project is a recorded copy in a temp directory, and no `git` the tool asks resolves to the repository this file sits in.
 * It is a repository tracking `packages/`, because `trackedTopLevelDirs` asks git in the project's checkout: a Region path is read as a path only when its first directory is tracked there, and otherwise the claim's Region lookup failed open and every "refused" test below spawned.
 * A spawn is refused before the claim when the engineer brief is not at its absolute path (#869), so the fixture writes a one-line brief.
 */
const PROJECT = join(FIXTURE_DIR, "project");
cpSync(fileURLToPath(new URL("./fixtures/wake-drain/project", import.meta.url)), PROJECT, { recursive: true });
writeFileSync(join(PROJECT, ".agent-org/roles/engineer.md"), "# engineer brief (a fixture's one line)\n");
mkdirSync(join(PROJECT, "packages/agent-org/src"), { recursive: true });
writeFileSync(join(PROJECT, "packages/agent-org/src/wake.ts"), "");
for (const args of [["init", "--quiet"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "-m", "fixture"]]) {
  execFileSync("git", args, { cwd: PROJECT, env: sandboxGitEnv(), stdio: "pipe" });
}
/** The children the tool spawns inherit `ATOMAUT_HOST`, which is set from this file. */
const HOST_FILE = join(FIXTURE_DIR, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: FIXTURE_DIR, binDir: join(FIXTURE_DIR, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(FIXTURE_DIR, "workers"), leads: join(FIXTURE_DIR, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { homeProjectDeclaration } = await import("../project-config.ts");
const { copyToolAndProject, importClosure, toolFile } = await import("./copied-tool-fixture.ts");
const { deliver: settlingDeliver } = await import("../wake/fyi-queue.ts");
const { route, withSpareInstances, engineerEligibility, EXIT, DRAINED_SEEN } = await import("../wake/exit-and-limits.ts");
const { engineerRoles, spawnableRole } = await import("../wake/pull-request-spawn-orders.ts");
const { activeDrain, drainedRoles, drainInForce, cyclesReport, spawnClaimability, rowOfOrder, CLEAN_CYCLES_TARGET } = await import("../wake/release-line-and-seats.ts");
const { readSpareCycles, sparePathsFrom } = await import("../wake/session-endings.ts");
const { spareRoles } = await import("../wake/merge-queue-wait.ts");
const { drainReason } = await import("../row-claim/runner-rule.ts");
const { claimRow } = await import("../row-claim.ts");
const { REPO } = await import("../project-identity.ts");
const { createFakeCodeHost } = await import("../plugins/fakes/code-host.ts");
const { fakeRow } = await import("../plugins/fakes/code-host-rows.ts");
const { fakePull } = await import("../plugins/fakes/code-host-pulls.ts");
const { substituteCodeHost, forgetActivation } = await import("../plugins/active.ts");
/** #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};
const deliver: typeof settlingDeliver = (orders, agents, roster, deps) => settlingDeliver(orders, agents, roster, { ...deps, sleep: noSettle });


const agents = (spec: Record<string, string>) =>
  Object.entries(spec).map(([label, status]) => ({ label, status }));
/**
 * The three standing engineers, drained in the fixture roster. A drained role is never spawned into, even when absent: an instance started under its address would be refused at the claim and sit holding the row.
 */
const STANDING = ["worker-capture", "worker-judge", "worker-tooling"];
const WAKE_ENTRY = fileURLToPath(new URL("../wake.ts", import.meta.url));
const ALL_IDLE = agents(Object.fromEntries(STANDING.map((r) => [r, "idle"])));

/**
 * The order the pool gets. The pool has no ceiling, so a row no standing role can take goes to a fresh instance named for the row, and the refusal `route` reports is what names the drain.
 */
const ROW_ORDER = {
  session: "engineers",
  cause: "ready-row-unclaimed",
  causeKey: "engineers/ready-row-unclaimed/2131",
  prompt: "Ready row #2131 is unclaimed. Claim it with `--session=<you>`.",
};
/** Nobody is running: every engineer role is absent from herdr's workspace list. */
const NOBODY = agents({ ceo: "working", "product-manager": "working" });

const SESSIONS_JSON = ".agent-org/roles/sessions.json";

/**
 * THE ROSTER AS IT WAS BEFORE #2505, AS A FIXTURE. The drain mechanism outlived its only user: #2505 retired the three
 * standing engineers, so a11ign's real file marks NO role `drain` and every test below that needs a drained role would have
 * nothing to drain. The fixture project's roster is that file as it stood at `90b65b787` -- the three standing engineers
 * `role: "engineer"`, `drain: true`, in file order, before the spare family -- so `engineerRoles`, `drainedRoles`,
 * `activeDrain` and the row-claim CLI are each driven through the READER of a file that marks them, not through a
 * literal list. That a11ign's own file marks none is a11ign's invariant (#3233), not this suite's.
 */
const DRAINED_SESSIONS = join(PROJECT, SESSIONS_JSON);
/** The copy's roster, which the CLI reads, marks the standing three drained. */
const DRAINED_SESSIONS_TEXT = readFileSync(DRAINED_SESSIONS, "utf8");
/**
 * What `engineerRoles` reads from the fixture: the standing three, as `wake` offered work to them. The spares are a family that grows, so the test names the five holding a process rather than reading them off this list.
 */
const DRAINED_ROSTER = engineerRoles(DRAINED_SESSIONS);
/**
 * A ledger line carries `rows`, and only a clean line with exactly one row counts; a line without it is legacy. The ledger, not the roster, decides whether the drain is in force.
 */
const CLEAN_CYCLE = JSON.stringify({ role: "worker-4", row: 2131, at: 1, rows: [2131], clean: true, why: "fixture" });
const FAILED = JSON.stringify({ role: "worker-4", row: 2131, at: 2, rows: [2131], clean: false, why: "fixture" });

/**
 * A ledger file's text as `activeDrain`'s `read` -- cast once here, since a `readFileSync` overload set is not a lambda.
 * @param text the ledger's text, returned for any read
 */
const reading = (text: string) => (() => text) as unknown as typeof readFileSync;

/**
 * The tick's own wiring for the drain: what `main` builds from the two files and hands `deliver`. Tests read `drained` from `sessions.json` rather than a literal list, so a deleted field fails them.
 * @param drained the roles the drain holds, as `activeDrain` returns them
 */
function drainDeps(drained: string[]) {
  return { drained, ineligibleReason: engineerEligibility({ drained, lookup: () => [] }) };
}

/**
 * The fixture roster, except the `drain` field is gone.
 * @param dir the directory the edited roster is written into
 */
function withoutDrainField(dir: string): string {
  const file = JSON.parse(DRAINED_SESSIONS_TEXT) as { live: { drain?: boolean }[] };
  for (const s of file.live) delete s.drain;
  const path = join(dir, "sessions-undrained.json");
  writeFileSync(path, JSON.stringify(file));
  return path;
}

test("#2505: the drain reader finds the mark in a roster that has one, and finds none in the same roster without it", () => {
  const dir = mkdtempSync(join(tmpdir(), "wake-drain-reader-"));
  try {
    assert.deepEqual(drainedRoles(DRAINED_SESSIONS), STANDING, "the fixture marks exactly the three standing engineers");
    assert.deepEqual(drainedRoles(withoutDrainField(dir)), []);
    assert.deepEqual(DRAINED_ROSTER, STANDING, "and lists them, in file order, ahead of the family");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2324: a spare is never marked drained", () => {
  const spares = (JSON.parse(DRAINED_SESSIONS_TEXT) as { live: { name: string, spare?: boolean }[] }).live.filter((e) => e.spare === true).map((e) => e.name);
  assert.ok(spares.length > 0, "POSITIVE CONTROL: the roster has a spare, or the emptiness below is two empty lists agreeing");
  assert.deepEqual(spares.filter((r) => drainedRoles(DRAINED_SESSIONS).includes(r)), [], "a spare is disposable and is ended by the teardown; draining one would leave no role to spawn into");
  assert.deepEqual(spareRoles(DRAINED_SESSIONS).filter((r) => drainedRoles(DRAINED_SESSIONS).includes(r)), []);
});

test("#2324 (1) ACCEPTANCE: all three standing engineers IDLE and drained -> `deliver` starts a spare, prompting no standing one", () => {
  const herdr = recordingHerdr();
  const drained = activeDrain({ cycles: "x", read: reading(""), sessions: DRAINED_SESSIONS });
  const got = deliver([ROW_ORDER], ALL_IDLE, DRAINED_ROSTER, { run: herdr.run, ...drainDeps(drained) });

  assert.deepEqual(got.sent, ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.deepEqual(got.refused, []);
  assert.equal(herdr.said("agent prompt").length, 1);
  assert.ok(herdr.said("agent prompt")[0].includes("agent prompt worker-2131 "), "the one prompt went to the spare");
  assert.deepEqual(herdr.said("/clear"), [], "no standing engineer was cleared, let alone prompted");
});

test("#2324 (1) POSITIVE CONTROL: the same fixture with the `drain` field REMOVED prompts the idle standing engineer", () => {
  const dir = mkdtempSync(join(tmpdir(), "wake-drain-"));
  try {
    const herdr = recordingHerdr();
    const drained = activeDrain({ cycles: "x", read: reading(""), sessions: withoutDrainField(dir) });
    assert.deepEqual(drained, [], "nothing else changed: the field is the only difference");
    const got = deliver([ROW_ORDER], ALL_IDLE, DRAINED_ROSTER, { run: herdr.run, ...drainDeps(drained) });

    assert.deepEqual(got.sent, ["worker-capture <- engineers/ready-row-unclaimed/2131"],
      "the first idle standing engineer takes it, exactly as before this row");
    assert.deepEqual(herdr.said("workspace create"), [], "and nothing was spawned");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2324: with every spare taken, the drained three are STILL not offered the row, and the refusal names the drain", () => {
  const herdr = recordingHerdr();
  const spares = ["worker-4", "worker-5", "worker-6", "worker-7", "worker-8"];
  const everyone = agents(Object.fromEntries([...DRAINED_ROSTER, ...spares].map((r) => [r, STANDING.includes(r) ? "idle" : "working"])));
  const routed = route("engineers", everyone, withSpareInstances(DRAINED_ROSTER, everyone), engineerEligibility({ drained: drainedRoles(DRAINED_SESSIONS) }));
  assert.match(String((routed as { refusal: string }).refusal), /no engineer is idle and allowed to claim \(worker-capture=drained \(#2324\), worker-judge=drained \(#2324\), worker-tooling=drained \(#2324\), worker-4=working/);
  assert.ok(String((routed as { refusal: string }).refusal).includes(DRAINED_SEEN));

  const got = deliver([ROW_ORDER], everyone, DRAINED_ROSTER, { run: herdr.run, ...drainDeps(drainedRoles(DRAINED_SESSIONS)) });
  assert.deepEqual(got.sent, ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.ok(herdr.said("agent prompt").every((line) => line.includes("worker-2131")),
    "the row falls to the new instance, never to a drained engineer");
});

test("#2324: a drained role is never SPAWNED INTO either, even when its own process is absent", () => {
  const got = spawnableRole(ROW_ORDER, NOBODY, DRAINED_ROSTER, STANDING);
  assert.deepEqual(got, { role: "worker-2131" });
  assert.deepEqual(spawnableRole(ROW_ORDER, NOBODY, DRAINED_ROSTER), { role: "worker-capture" },
    "control: without the drain the first absent role is the standing one, as it always was");
});

test("#2324 (2): a drained role holding a row still receives the orders about THAT row; only a new-row order skips it", () => {
  const herdr = recordingHerdr();
  const aboutItsRow = { session: "worker-judge", cause: "review-verdict", causeKey: "worker-judge/review-verdict/2100",
    prompt: "PR #2100 has CHANGES_REQUESTED." };
  const got = deliver([aboutItsRow, ROW_ORDER], ALL_IDLE, DRAINED_ROSTER, { run: herdr.run, ...drainDeps(drainedRoles(DRAINED_SESSIONS)) });

  assert.deepEqual(got.sent, [
    "worker-judge <- worker-judge/review-verdict/2100",
    "worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)",
  ], "the named order reached the drained engineer; the pool order went to a spare");
  assert.deepEqual(got.refused, []);
});

test("#2324: drainInForce -- in force until the NEWEST line fails, and an empty ledger is in force", () => {
  assert.equal(drainInForce([]), true, "nothing has failed, and nothing else would ever start the count");
  assert.equal(drainInForce([{ clean: true }, { clean: true }]), true);
  assert.equal(drainInForce([{ clean: true }, { clean: false }]), false);
  assert.equal(drainInForce([{ clean: false }, { clean: true }]), true, "the MOST RECENT line decides, not the worst");
});

test("#2324 (4) ACCEPTANCE: with the last ledger line `clean: false` the same fixture prompts the standing engineer", () => {
  const herdr = recordingHerdr();
  const lifted = activeDrain({ cycles: "x", read: reading(`${CLEAN_CYCLE}\n${FAILED}\n`), sessions: DRAINED_SESSIONS });
  assert.deepEqual(lifted, [], "the drain lifted itself: nobody edited sessions.json");
  const got = deliver([ROW_ORDER], ALL_IDLE, DRAINED_ROSTER, { run: herdr.run, ...drainDeps(lifted) });

  assert.deepEqual(got.sent, ["worker-capture <- engineers/ready-row-unclaimed/2131"]);
  assert.deepEqual(herdr.said("workspace create"), []);
  assert.deepEqual(activeDrain({ cycles: "x", read: reading(`${FAILED}\n${CLEAN_CYCLE}\n`), sessions: DRAINED_SESSIONS }), STANDING);
});

test("#2324: an unreadable ledger line is a FAILED cycle, so it lifts the drain instead of hiding behind the last clean one", () => {
  assert.deepEqual(activeDrain({ cycles: "x", read: reading(`${CLEAN_CYCLE}\nnot json\n`), sessions: DRAINED_SESSIONS }), []);
});

/**
 * The claim has no `run` to read GitHub through: the code host is the fake's, and a `run` that is reached says so.
 * @param args the `gh` arguments the claim passed
 */
const noRun = (args: string[]): string => {
  throw new Error(`a claim reached \`gh ${args.join(" ")}\` through its run: GitHub is the code host's`);
};

/**
 * The fake code host holding what the claim's three reads see of row 2131 (A11-160, step 9): its blockedBy edge (`OPEN`: blocked by the open #2323; `CLOSED`: by the closed one; `NONE`: by nothing), its Region,
 * and the open pull request #2300 touching `prFiles` (`null`: no repository's list of open pull requests can be read). The `run` the claim is handed is `noRun`: the default one is the wake's own `gh`, which the first
 * wave rehearses before it reads (the process cases below), and the fake has no `gh` to rehearse.
 * The claim reads the open pull requests once per declared repository, however many rows it is asked about.
 * @param given the fake's options
 * @param given.edge how row 2131 is blocked: `OPEN`, `CLOSED` or `NONE`
 * @param given.prFiles the files of pull request #2300, or `null` when the open list cannot be read
 * @param given.region the Region that row 2131 declares
 */
function claimWorld({ edge = "OPEN", prFiles = ["packages/agent-org/src/wake.ts"] as string[] | null,
  region = "packages/agent-org/src/wake.ts" } = {}) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = REPO;
  for (const row of [2131, 2132]) {
    world.rows.set(row, fakeRow(world, row, { body: `## Region\n\n\`\`\`\n${region}\n\`\`\`\n`, blockedBy: edge === "NONE" ? [] : [2323] }));
  }
  if (edge !== "NONE") world.rows.set(2323, fakeRow(world, 2323, { state: edge === "CLOSED" ? "CLOSED" : "OPEN" }));
  if (prFiles === null) {
    for (const { repo } of homeProjectDeclaration().code) world.rules.listRefused.set(repo, new Error("gh: pr list failed"));
  } else {
    fakePull(world, 2300, { body: "Closes #2299", files: prFiles });
  }
  substituteCodeHost(host);
  const openPrReads = () => world.calls.filter((call) => call.startsWith("openPullsWithFilesOf "));
  return { world, openPrReads, claimable: (over: { warn?: (line: string) => void } = {}) => spawnClaimability({ run: noRun, ...over }) };
}

/**
 * Delivers the row order through `deliver` with the claim's precheck. No instance is created to be refused and sit idle.
 * @param claimable the claim's precheck, returning the refusal or `null`
 */
const SPAWNING = (claimable: (o: { causeKey: string }) => string | null) => {
  const herdr = recordingHerdr();
  const got = deliver([ROW_ORDER], NOBODY, ["worker-4"], { run: herdr.run, claimable });
  return { herdr, got };
};

/** A `herdr` that records every call and answers `workspace create` as the live org did on 2026-09-23. */
function recordingHerdr() {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (args: string[]) => {
    calls.push(args);
    const answered = pane(args);
    if (answered !== null) return answered;
    if (args.join(" ").includes("workspace create")) {
      return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
    }
    return "{}";
  };
  return { calls, run, said: (verb: string) => calls.map((c) => c.join(" ")).filter((s) => s.includes(verb)) };
}

test("#2324: rowOfOrder reads the row from the pool order's causeKey, and only from that shape", () => {
  assert.equal(rowOfOrder(ROW_ORDER), 2131);
  assert.equal(rowOfOrder({ causeKey: "engineers/draft-awaiting-verdict/2131x" }), null);
});

test("#2324 (5) ACCEPTANCE: an open blockedBy edge starts NO spawn, and the refusal names the #1886 check", () => {
  const { claimable } = claimWorld({ edge: "OPEN" });
  const { herdr, got } = SPAWNING(claimable());

  assert.deepEqual(herdr.said("workspace create"), [], "no pane was opened for a row the claim would refuse");
  assert.deepEqual(got.sent, []);
  assert.match(got.refused[0], /no spawn: #2131 would be refused at the claim by the `blockedBy` check \(#1886\): blocked by still-open #2323/);
});

test("#2324 (5) POSITIVE CONTROL: the same row with the edge CLOSED spawns", () => {
  const { claimable } = claimWorld({ edge: "CLOSED", prFiles: [] });
  const { herdr, got } = SPAWNING(claimable());
  assert.deepEqual(got.sent, ["worker-4 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.equal(herdr.said("workspace create").length, 1);
});

test("#2324 (5): a Region that overlaps an open PR's files starts NO spawn, and the refusal names the B4 check", () => {
  const { claimable } = claimWorld({ edge: "NONE" });
  const { herdr, got } = SPAWNING(claimable());

  assert.deepEqual(herdr.said("workspace create"), []);
  assert.match(got.refused[0], /no spawn: #2131 would be refused at the claim by the file-overlap check \(B4\): overlaps #2300, which already touches: packages\/agent-org\/src\/wake\.ts/);
});

test("#2324 (5) POSITIVE CONTROL: the same row against a PR touching OTHER files spawns", () => {
  const { claimable } = claimWorld({ edge: "NONE", prFiles: ["docs/elsewhere.md"] });
  const { got } = SPAWNING(claimable());
  assert.deepEqual(got.sent, ["worker-4 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
});

test("#2324: the open-PR list is read ONCE per tick however many rows are asked, and never for a row with no Region", () => {
  const gh = claimWorld({ edge: "NONE", prFiles: ["docs/elsewhere.md"] });
  const check = gh.claimable();
  assert.equal(check({ causeKey: "engineers/ready-row-unclaimed/2131" }), null);
  assert.equal(check({ causeKey: "engineers/ready-row-unclaimed/2132" }), null);
  const repositories = homeProjectDeclaration().code.length;
  assert.ok(repositories >= 2, "POSITIVE CONTROL: with one repository this assertion could not tell a per-row read from a per-tick one");
  assert.equal(gh.openPrReads().length, repositories);
  const none = claimWorld({ edge: "NONE", region: "" });
  assert.equal(none.claimable()({ causeKey: "engineers/ready-row-unclaimed/2131" }), null);
  assert.deepEqual(none.openPrReads(), [], "no Region to compare, so the expensive read is skipped");
});

/** The give-up is long so a loaded host cannot trip it; only a reader that reads one by one spends it. */
const STUB_GIVE_UP_MS = 15_000;
const STUB_POLL_MS = 5;
/**
 * No read answers until every declared repository's read has stamped its start, and the first repository's read waits for every other read's end, so a reader that reads one by one can never satisfy that wait and runs out the give-up.
 * The first repository's read finishes last, so a merge in finishing order would name #2301 rather than #2300.
 */
const STUB_GH = `#!${process.execPath}
const { appendFileSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
const json = args[args.indexOf("--json") + 1];
const send = (value) => process.stdout.write(JSON.stringify(value));
if (args[0] === "issue" && json === "blockedBy") send({ blockedBy: { nodes: [] } });
else if (args[0] === "issue" && json.split(",").includes("body")) send({ body: "## Region\\n\\n\`\`\`\\npackages/agent-org/src/wake.ts\\n\`\`\`\\n" });
else if (args[0] === "pr" && args[1] === "list") {
  const repo = args[args.indexOf("--repo") + 1];
  const giveUp = Date.now() + ${STUB_GIVE_UP_MS};
  const stamp = (what) => appendFileSync(process.env.STUB_LOG, what + " " + repo + " " + Date.now() + "\\n");
  const stamped = (what) => readFileSync(process.env.STUB_LOG, "utf8").split("\\n").filter((line) => line.startsWith(what + " ")).length;
  const until = (what, count, then) => (stamped(what) >= count || Date.now() > giveUp ? then() : setTimeout(until, ${STUB_POLL_MS}, what, count, then));
  const others = Number(process.env.STUB_EXPECT) - 1;
  const slow = repo === process.env.STUB_SLOW;
  const answer = () => {
    stamp("end");
    if (repo === process.env.STUB_REFUSE) { process.stderr.write("gh: HTTP 502\\n"); process.exit(1); }
    send([{ number: slow ? 2300 : 2301, changedFiles: 1, files: [{ path: "packages/agent-org/src/wake.ts" }], body: "" }]);
  };
  stamp("start");
  until("start", others + 1, () => (slow ? until("end", others, answer) : answer()));
} else { process.stderr.write("unexpected gh call: " + args.join(" ")); process.exit(2); }
`;

/**
 * Runs `spawnClaimability()` with its DEFAULT `run` against the stub; returns the verdict, what was said, and the stamped starts and ends.
 * The default `run` is the wake's own `gh`, the only one handed the gate's batch, so the overlap can be seen only through a real `gh` on PATH. The stamps are whole milliseconds, so a start and an end may tie.
 * @param refuse the repository whose read the stub refuses, or `null` for none
 */
function readThroughStubGh(refuse: string | null) {
  const dir = mkdtempSync(join(tmpdir(), "wake-open-prs-"));
  const saved = { PATH: process.env.PATH, STUB_LOG: process.env.STUB_LOG, STUB_EXPECT: process.env.STUB_EXPECT, STUB_SLOW: process.env.STUB_SLOW, STUB_REFUSE: process.env.STUB_REFUSE };
  try {
    writeFileSync(join(dir, "gh"), STUB_GH);
    chmodSync(join(dir, "gh"), 0o755);
    const repos = homeProjectDeclaration().code.map(({ repo }) => repo);
    Object.assign(process.env, { PATH: `${dir}:${saved.PATH ?? ""}`, STUB_LOG: join(dir, "stamps"), STUB_EXPECT: String(repos.length), STUB_SLOW: repos[0], STUB_REFUSE: refuse ?? "" });
    const said: string[] = [];
    const verdict = spawnClaimability({ warn: (line) => said.push(line) })({ causeKey: "engineers/ready-row-unclaimed/2131" });
    const stamps = readFileSync(join(dir, "stamps"), "utf8").trim().split("\n").map((line) => line.split(" "))
      .map(([what, repo, at]) => ({ what, repo, at: Number(at) }));
    return { verdict, said, stamps, repos };
  } finally {
    Object.entries(saved).forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; });
    rmSync(dir, { recursive: true, force: true });
  }
}

test("#3566 (9b): the wake's open-pull-request reads of every declared repository are IN FLIGHT TOGETHER, and the answer is the one read one by one gave", () => {
  const { verdict, stamps, repos } = readThroughStubGh(null);
  assert.ok(repos.length >= 2, "POSITIVE CONTROL: with one repository there is nothing to overlap");
  const starts = stamps.filter((s) => s.what === "start").map((s) => s.at);
  const ends = stamps.filter((s) => s.what === "end").map((s) => s.at);
  assert.equal(starts.length, repos.length, "every declared repository was read, once");
  assert.ok(Math.max(...starts) <= Math.min(...ends), `every read started before any finished (starts ${starts}, ends ${ends})`);
  assert.match(String(verdict), /overlaps #2300, which already touches: packages\/agent-org\/src\/wake\.ts/);
});

test("#3566 (9b): one refused repository still leaves the read INCONCLUSIVE with its own line, and the row is offered a spawn", () => {
  const { verdict, said, repos } = readThroughStubGh("a11ign/agent-org");
  assert.equal(verdict, null, "fail OPEN, as before");
  assert.ok(said.some((line) => line.startsWith(`row-claim: could not read ${repos[1]}'s open pull requests`)), `the refused repository is named: ${said.join(" | ")}`);
  assert.ok(said.some((line) => /^wake: could not read the open pull requests -- offering #2131 a spawn anyway \(B4 fails open\)\.$/.test(line)));
});

test("#3566 (9b), over the fake: the overlap is named from the FIRST declared repository's list, however many repositories hold an overlapping pull request", () => {
  const { world, claimable } = claimWorld({ edge: "NONE" });
  const [first, second] = homeProjectDeclaration().code.map(({ repo }) => repo);
  assert.equal(first, world.repo, "POSITIVE CONTROL: the world's own pull requests are the first repository's");
  world.rules.otherRepos.set(second, new Map([[2301, { ...(world.pulls.get(2300) as NonNullable<ReturnType<typeof world.pulls.get>>), number: 2301 }]]));
  assert.match(String(claimable()({ causeKey: "engineers/ready-row-unclaimed/2131" })), /overlaps #2300, which already touches: packages\/agent-org\/src\/wake\.ts/);
});

test("#3566 (9b), over the fake: one refused repository still leaves the read INCONCLUSIVE with its own line, and the row is offered a spawn", () => {
  const { world, claimable } = claimWorld({ edge: "NONE" });
  const [, second] = homeProjectDeclaration().code.map(({ repo }) => repo);
  world.rules.listRefused.set(second, new Error("gh: HTTP 502"));
  const said: string[] = [];
  assert.equal(claimable({ warn: (line) => said.push(line) })({ causeKey: "engineers/ready-row-unclaimed/2131" }), null, "fail OPEN, as before");
  assert.ok(said.some((line) => line.startsWith(`row-claim: could not read ${second}'s open pull requests`)), `the refused repository is named: ${said.join(" | ")}`);
  assert.ok(said.some((line) => /^wake: could not read the open pull requests -- offering #2131 a spawn anyway \(B4 fails open\)\.$/.test(line)));
});

test("#2324: a lookup that CANNOT ASK offers the row and SAYS SO, as the claim's own checks do", () => {
  const gh = claimWorld({ edge: "NONE", prFiles: null });
  const said: string[] = [];
  const check = gh.claimable({ warn: (line) => said.push(line) });
  assert.equal(check({ causeKey: "engineers/ready-row-unclaimed/2131" }), null, "fail OPEN: an outage must not stop spawning");
  assert.match(said.join("\n"), /could not read the open pull requests -- offering #2131 a spawn anyway \(B4 fails open\)/);
});

test("#2324: an order whose row cannot be read is refused rather than spawned for, and says why", () => {
  const { claimable, world } = claimWorld();
  assert.match(String(claimable()({ causeKey: "engineers/ready-row-unclaimed/none" })), /cannot tell which row/);
  assert.deepEqual(world.calls, [], "nothing was asked of GitHub");
});

test("#2324: an order the standing path takes is never prechecked -- the precheck is the SPAWN's, not `route`'s", () => {
  const herdr = recordingHerdr();
  let asked = 0;
  const got = deliver([ROW_ORDER], ALL_IDLE, DRAINED_ROSTER, { run: herdr.run, claimable: () => { asked += 1; return "no"; } });
  assert.deepEqual(got.sent, ["worker-capture <- engineers/ready-row-unclaimed/2131"]);
  assert.equal(asked, 0, "no lookup was paid for an order a standing engineer took");
});

test("#2324 (6): an EMPTY ledger is not printed as 0 -- it exits non-zero and says nothing was counted", () => {
  const got = cyclesReport([], STANDING);
  assert.notEqual(got.exit, 0);
  assert.equal(got.stdout, "");
  assert.match(got.stderr, /ledger is EMPTY/);
  assert.match(got.stderr, new RegExp(`NOT 0 of ${CLEAN_CYCLES_TARGET}`));
});

test("#2324 (6): a non-empty ledger prints the run length, the last line and the drain's state", () => {
  const ledger = [JSON.parse(FAILED), JSON.parse(CLEAN_CYCLE), JSON.parse(CLEAN_CYCLE)];
  const got = cyclesReport(ledger, STANDING);
  assert.equal(got.exit, 0);
  assert.match(got.stdout, /clean cycles in the current run: 2 of 20\n/);
  assert.ok(got.stdout.includes(`last ledger line: ${JSON.stringify(ledger[2])}`));
  assert.match(got.stdout, /drain: IN FORCE on worker-capture, worker-judge, worker-tooling/);
  const broken = cyclesReport([...ledger, JSON.parse(FAILED)], STANDING);
  assert.match(broken.stdout, /clean cycles in the current run: 0 of 20/, "a failure resets the run to a REAL zero");
  assert.match(broken.stdout, /drain: LIFTED/);
});

const spawnCycles = (dir: string) => spawnSync(process.execPath, [WAKE_ENTRY, "--cycles", `--ledger=${join(dir, "wake-ledger")}`],
  { encoding: "utf8", env: { ...process.env, HOME: dir } });

test("#2324 (6): THE COMMAND -- `wake.ts --cycles` on an empty ledger exits non-zero, and reads the ledger the teardown writes", () => {
  const dir = mkdtempSync(join(tmpdir(), "wake-cycles-"));
  try {
    const empty = spawnCycles(dir);
    assert.equal(empty.status, EXIT.ATTENTION);
    assert.match(empty.stderr, /ledger is EMPTY/);
    assert.equal(empty.stdout, "", "no `0` was printed");

    writeFileSync(sparePathsFrom(join(dir, "wake-ledger")).cycles, `${CLEAN_CYCLE}\n${CLEAN_CYCLE}\n${CLEAN_CYCLE}\n`);
    const counted = spawnCycles(dir);
    assert.equal(counted.status, 0);
    assert.match(counted.stdout, /clean cycles in the current run: 3 of 20/);
    assert.deepEqual(readSpareCycles(sparePathsFrom(join(dir, "wake-ledger")).cycles).length, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2324 (3): a drained role is refused with a reason that NAMES the drain, and says what still reaches it", () => {
  const reason = drainReason("worker-judge", STANDING);
  assert.ok(reason);
  assert.match(reason as string, /worker-judge is DRAINED/);
  assert.match(reason as string, /"drain": true/);
  assert.match(reason as string, /sessions\.json/);
  assert.match(reason as string, /rework and review orders on a row you hold still reach you/);
});

test("#2324 (3) POSITIVE CONTROLS: a spare and an undrained role are not refused, and neither is anyone once the drain lifted", () => {
  assert.equal(drainReason("worker-4", STANDING), null, "a spare is not marked drain");
  assert.equal(drainReason("orchestrator", STANDING), null);
  assert.equal(drainReason("worker-judge", []), null, "the drain lifts itself: `activeDrain` returns none after a failed cycle");
});

/**
 * A claim has no `run` for GitHub: the code host is the fake's, holding one `ready` row (and, when it is already the session's, its labels).
 * @param cmd the command the claim tried to run
 */
const noGh = (cmd: string): string => {
  throw new Error(`a claim reached \`${cmd}\` through its run: GitHub is the code host's`);
};

/** A row that satisfies the issue template and names no file, so the claim's other checks have nothing to refuse and the drain is the one under test. */
const ROW_BODY = "## Region\n\nNo file declared here.\n\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\nTRUE ALREADY\n";

const claimAs = (session: string, drained: string[], { alreadyMine = false }: { alreadyMine?: boolean } = {}) => {
  readyRow(session, { alreadyMine });
  return claimRow(2324, session, { run: noGh as never, moveStatus: () => ({ moved: true }), drained });
};
function readyRow(session: string, { alreadyMine }: { alreadyMine: boolean }) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  const row = fakeRow(host.rowsWorld, 2324, { title: "A row", body: ROW_BODY, labels: ["ready", ...(alreadyMine ? [`session:${session}`, "in-progress"] : [])], onBoard: true });
  host.rowsWorld.rows.set(2324, row);
  substituteCodeHost(host);
  return row;
}

test("#2324 (3) ACCEPTANCE: `claimRow` by a drained role is refused, naming the drain, and NOTHING is written", () => {
  const row = readyRow("worker-judge", { alreadyMine: false });
  const got = claimRow(2324, "worker-judge", { run: noGh as never, moveStatus: () => ({ moved: true }), drained: STANDING });
  assert.equal(got.claimed, false);
  assert.match((got as { reason: string }).reason, /worker-judge is DRAINED/);
  assert.deepEqual([row.labels, row.comments], [["ready"], []], "a refused claim leaves the row exactly as it found it");
});

test("#2324 (3) POSITIVE CONTROLS through `claimRow`: a spare claims, an empty drain claims, and a drained role RESUMING its own row claims", () => {
  assert.equal(claimAs("worker-4", STANDING).claimed, true, "a spare is not drained");
  assert.equal(claimAs("worker-judge", []).claimed, true, "the same drained role once the drain lifted");
  assert.equal(claimAs("worker-judge", STANDING, { alreadyMine: true }).claimed, true,
    "a row the role already holds is not a NEW row: resuming dispatched -> started must keep working");
});

const ROW_CLAIM_ENTRY = fileURLToPath(new URL("../row-claim.ts", import.meta.url));
const GH_READY_ROW = `#!/bin/sh
case "$*" in
  *"api repos/"*"/issues/"*"/"*) exit 1 ;;
  *"api repos/"*"/issues/"*) printf '%s' '{"number":2324,"title":"A row","state":"open","labels":[{"name":"ready"}]}' ;;
  *) exit 1 ;;
esac
`;

const TEARDOWN_ATTEMPTS = 20;
const TEARDOWN_PAUSE_MS = 100;

/**
 * Drives `row-claim.ts claim` itself, since an injected seam is what a deleted call goes around; with no ledger the drain stays in force.
 * CI's clone is refused by the launch gate, so the launch reason is set.
 * @param session the session that claims the row
 * @param ledger the cycle ledger's text, or `null` to write none
 */
function claimProcess(session: string, ledger: string | null) {
  const dir = mkdtempSync(join(tmpdir(), "row-claim-drain-"));
  try {
    writeFileSync(join(dir, "gh"), GH_READY_ROW);
    chmodSync(join(dir, "gh"), 0o755);
    if (ledger !== null) {
      const path = sparePathsFrom(join(dir, ".cache/atomaut/wake-ledger")).cycles;
      mkdirSync(join(dir, ".cache/atomaut"), { recursive: true });
      writeFileSync(path, ledger);
    }
    const { entry, env } = copyClosureAsRepo(join(dir, "checkout"));
    return spawnSync(process.execPath, [entry, "claim", "2324", `--session=${session}`], {
      encoding: "utf8",
      env: { ...sandboxGitEnv(), ...env, HOME: dir, PATH: `${dir}:${process.env.PATH ?? ""}`, A11Y_POLICY_LAUNCH_REASON: "#2324 drives the CLI" },
    });
  } finally {
    removeFixture(dir);
  }
}

/**
 * Copies the entry's import closure, the rule directory and `sessions.json` into `copyRoot`, as an up-to-date repo.
 * The copy is of the working tree, so a mutation made there is the one under test, and it is a one-commit repo whose `origin/main` is that commit, since CI's clone has none and the CLI refuses when it cannot tell whether its rule is current.
 * The rule directory is reached by a string `localImports` cannot read.
 * `git commit` forks a detached maintenance child once a repo holds 100 loose objects, so the copy's repo never auto-maintains.
 * @param copyRoot the directory to copy into
 */
function copyClosureAsRepo(copyRoot: string): { entry: string; env: Record<string, string> } {
  const rules = readdirSync(toolFile("src/row-claim")).map((name) => toolFile(`src/row-claim/${name}`));
  const copy = copyToolAndProject(ROW_CLAIM_ENTRY, importClosure(ROW_CLAIM_ENTRY, rules), copyRoot);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
    { cwd: copyRoot, env: sandboxGitEnv(), stdio: "pipe" });
  mkdirSync(join(copyRoot, dirname(SESSIONS_JSON)), { recursive: true });
  writeFileSync(join(copyRoot, SESSIONS_JSON), DRAINED_SESSIONS_TEXT);
  git("init", "--quiet");
  git("config", "maintenance.auto", "false");
  git("config", "gc.auto", "0");
  git("add", "-A");
  git("commit", "--quiet", "-m", "copy");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  return copy;
}

/**
 * Retries the whole removal while something is still writing: `rmSync`'s own `maxRetries` re-runs the `rmdir` without emptying the directory, so only a new removal sees an entry created after the scan. Without that retry a bare `rmSync` throws ENOTEMPTY while a writer is inside.
 * @param dir the fixture directory to remove
 */
function removeFixture(dir: string): void {
  for (let attempt = 1; ; attempt++) {
    if (removeOnce(dir, attempt)) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, TEARDOWN_PAUSE_MS);
  }
}

function removeOnce(dir: string, attempt: number): boolean {
  try {
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOTEMPTY" || attempt === TEARDOWN_ATTEMPTS) throw error;
    return false;
  }
}

/**
 * The writer keeps creating files under the fixture's `.git` for a while, the shape of the detached maintenance child without depending on git's threshold.
 * Its sub-directories are made without `recursive`, which would re-create the fixture after the removal under test had finished.
 */
const GIT_WRITER = `
  const { writeFileSync, mkdirSync } = require("node:fs");
  const dir = process.argv[1];
  const until = Date.now() + 600;
  for (let i = 0; Date.now() < until; i++) {
    try {
      try { mkdirSync(dir + "/d" + (i % 7)); } catch (error) { if (error.code !== "EEXIST") throw error; }
      writeFileSync(dir + "/d" + (i % 7) + "/w" + i, "x");
    } catch (error) { process.exit(0); }
  }
`;

test("#2606 POSITIVE CONTROL: teardown completes while a writer is still creating files inside the fixture's `.git`", () => {
  const dir = mkdtempSync(join(tmpdir(), "row-claim-drain-"));
  const objects = join(dir, "checkout/.git/objects");
  mkdirSync(objects, { recursive: true });
  const writer = spawn(process.execPath, ["-e", GIT_WRITER, objects], { stdio: "ignore" });
  try {
    for (const deadline = Date.now() + 5000; readdirSync(objects).length === 0; ) {
      assert.ok(Date.now() < deadline, "the writer never started, so this control would prove nothing");
    }
    removeFixture(dir);
    assert.equal(existsSync(dir), false, "the fixture is gone although a writer was inside it when removal began");
  } finally {
    writer.kill();
    removeFixture(dir);
  }
});

test("#2606: the fixture repo is created with auto-maintenance OFF, so no detached git child outlives its commit", () => {
  const dir = mkdtempSync(join(tmpdir(), "row-claim-drain-"));
  try {
    const { entry } = copyClosureAsRepo(join(dir, "checkout"));
    const config = (key: string) => execFileSync("git", ["config", "--get", key], { cwd: join(dir, "checkout"), env: sandboxGitEnv(), encoding: "utf8" }).trim();
    assert.ok(entry.startsWith(dir), "the copy is the one this test built");
    assert.equal(config("maintenance.auto"), "false");
    assert.equal(config("gc.auto"), "0");
  } finally {
    removeFixture(dir);
  }
});

test("#2324 (3): THE COMMAND -- `row-claim claim` by a drained role refuses naming the drain; a failed cycle lifts it", () => {
  assert.deepEqual(drainedRoles(DRAINED_SESSIONS), STANDING, "the roster the CLI's copy carries is what marks them");
  const drained = claimProcess("worker-judge", null);
  assert.match(drained.stdout, /NOT CLAIMED: worker-judge is DRAINED/, `got stdout ${drained.stdout} stderr ${drained.stderr}`);
  assert.equal(drained.status, 1);

  const failed = `${JSON.stringify({ role: "worker-4", row: 1, at: 1, rows: [1], clean: false, why: "fixture" })}\n`;
  const lifted = claimProcess("worker-judge", failed);
  assert.ok(!/DRAINED/.test(lifted.stdout), `the ledger's failed line lifts the drain in the CLI too; got ${lifted.stdout}`);

  const spare = claimProcess("worker-4", null);
  assert.ok(!/DRAINED/.test(spare.stdout), `a spare is not drained; got ${spare.stdout}`);
});
