// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tracker here is the fake code host, and `gh` and `git` are answered in this process; the first-wave read that needs real processes is in the end-to-end file
/**
 * The spawn precheck of a row the drain would hand to a new instance: the claim checks (blockedBy, file overlap, the open pull requests read once per tick) run before a spawn is made.
 */
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { FIXTURE_DIR, deliver, homeProjectDeclaration, spawnableRole, spawnClaimability, REPO, createFakeCodeHost, fakeRow, fakePull, substituteCodeHost, forgetActivation, STANDING, ROW_ORDER, NOBODY, DRAINED_ROSTER, recordingHerdr } from "./drain-roster-fixture.ts";
import { PROJECT } from "./drain-roster-fixture.ts";
import { answeringPrograms, standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { committedProject } from "../../lib/git/project-git.test.support.ts";
import type { ClaimCheck, ClaimabilityOptions, ListCall } from "./drain-spawn-precheck.test.types.ts";

after(standInForFile(committedProject(PROJECT)));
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
 * @param arguments_ the `gh` arguments the claim passed
 */
const noRun = (arguments_: string[]): string => {
  throw new Error(`a claim reached \`gh ${arguments_.join(" ")}\` through its run: GitHub is the code host's`);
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
  return { world, openPrReads, claimable: (over: ClaimabilityOptions = {}) => spawnClaimability({ run: noRun, ...over }) };
}

/**
 * Delivers the row order through `deliver` with the claim's precheck. No instance is created to be refused and sit idle.
 * @param claimable the claim's precheck, returning the refusal or `null`
 */
const SPAWNING = (claimable: ClaimCheck) => {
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

/** The `gh` the wake's own claim asks, with the open list of the `refuse` repository refused: two views of the row, and the batch of list reads, which `node` is asked to run. */
const refusingList = (refuse: string): StandIn => (asked) => {
  const { file, args } = asked;
  if (file === "gh") return { stdout: JSON.stringify(args.includes("blockedBy") ? { blockedBy: { nodes: [] } } : { body: "## Region\n\n```\npackages/agent-org/src/wake.ts\n```\n", labels: [] }) };
  if (file !== "node") return committedProject(PROJECT)(asked);
  const calls = JSON.parse(args[2]) as ListCall[];
  return { stdout: JSON.stringify(calls.map((call) => answerOfList(call.args, refuse))) };
};

function answerOfList(arguments_: string[], refuse: string) {
  if (arguments_[arguments_.indexOf("--repo") + 1] === refuse) return { failed: true, stdout: "", stderr: "gh: HTTP 502\n", status: 1 };
  return { stdout: JSON.stringify([{ number: 2301, changedFiles: 1, files: [{ path: "packages/agent-org/src/wake.ts" }], body: "" }]) };
}

test("#3566 (9b): one refused repository still leaves the read INCONCLUSIVE with its own line, and the row is offered a spawn", async () => {
  const repos = homeProjectDeclaration().code.map(({ repo }) => repo);
  const said: string[] = [];
  const verdict = await answeringPrograms(refusingList("a11ign/agent-org"), () => spawnClaimability({ warn: (line) => { said.push(line); } })({ causeKey: "engineers/ready-row-unclaimed/2131" }));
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
  assert.equal(claimable({ warn: (line) => { said.push(line); } })({ causeKey: "engineers/ready-row-unclaimed/2131" }), null, "fail OPEN, as before");
  assert.ok(said.some((line) => line.startsWith(`row-claim: could not read ${second}'s open pull requests`)), `the refused repository is named: ${said.join(" | ")}`);
  assert.ok(said.some((line) => /^wake: could not read the open pull requests -- offering #2131 a spawn anyway \(B4 fails open\)\.$/.test(line)));
});

test("#2324: a lookup that CANNOT ASK offers the row and SAYS SO, as the claim's own checks do", () => {
  const gh = claimWorld({ edge: "NONE", prFiles: null });
  const said: string[] = [];
  const check = gh.claimable({ warn: (line) => { said.push(line); } });
  assert.equal(check({ causeKey: "engineers/ready-row-unclaimed/2131" }), null, "fail OPEN: an outage must not stop spawning");
  assert.match(said.join("\n"), /could not read the open pull requests -- offering #2131 a spawn anyway \(B4 fails open\)/);
});

test("#2324: an order whose row cannot be read is refused rather than spawned for, and says why", () => {
  const { claimable, world } = claimWorld();
  assert.match(String(claimable()({ causeKey: "engineers/ready-row-unclaimed/none" })), /cannot tell which row/);
  assert.deepEqual(world.calls, [], "nothing was asked of GitHub");
});
