// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tracker here is the fake code host, and the only `gh` is a stub on PATH for the process cases (the first-wave read, the CLI); nothing imported reaches the real one
/**
 * The spawn precheck of a row the drain would hand to a new instance: the claim checks (blockedBy, file overlap, the open pull requests read once per tick) run before a spawn is made.
 */
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURE_DIR, deliver, homeProjectDeclaration, spawnableRole, spawnClaimability, REPO, createFakeCodeHost, fakeRow, fakePull, substituteCodeHost, forgetActivation, STANDING, ROW_ORDER, NOBODY, DRAINED_ROSTER, recordingHerdr } from "./drain-fixture.ts";

after(() => rmSync(FIXTURE_DIR, { recursive: true, force: true }));
afterEach(() => forgetActivation());

test("#2324: a drained role is never SPAWNED INTO either, even when its own process is absent", () => {
  const got = spawnableRole(ROW_ORDER, NOBODY, { roster: DRAINED_ROSTER, drained: STANDING });
  assert.deepEqual(got, { role: "worker-2131" });
  assert.deepEqual(spawnableRole(ROW_ORDER, NOBODY, { roster: DRAINED_ROSTER }), { role: "worker-capture" },
    "control: without the drain the first absent role is the standing one, as it always was");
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
  const got = deliver([ROW_ORDER], { agents: NOBODY, roster: ["worker-4"] }, { run: herdr.run, claimable });
  return { herdr, got };
};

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
    return readThroughStubGhIn(dir, refuse, saved.PATH);
  } finally {
    Object.entries(saved).forEach(([key, value]) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; });
    rmSync(dir, { recursive: true, force: true });
  }
}

function readThroughStubGhIn(dir: string, refuse: string | null, path: string | undefined) {
  writeFileSync(join(dir, "gh"), STUB_GH);
  chmodSync(join(dir, "gh"), 0o755);
  const repos = homeProjectDeclaration().code.map(({ repo }) => repo);
  Object.assign(process.env, { PATH: `${dir}:${path ?? ""}`, STUB_LOG: join(dir, "stamps"), STUB_EXPECT: String(repos.length), STUB_SLOW: repos[0], STUB_REFUSE: refuse ?? "" });
  const said: string[] = [];
  const verdict = spawnClaimability({ warn: (line) => said.push(line) })({ causeKey: "engineers/ready-row-unclaimed/2131" });
  const stamps = readFileSync(join(dir, "stamps"), "utf8").trim().split("\n").map((line) => line.split(" "))
    .map(([what, repo, at]) => ({ what, repo, at: Number(at) }));
  return { verdict, said, stamps, repos };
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
