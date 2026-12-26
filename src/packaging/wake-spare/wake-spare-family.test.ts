// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` and `herdr` here is an injected `run` seam; nothing imported spawns the real one
/**
 * Every fact read here (herdr, GitHub, the cycle ledger) is injected, so the row's Acceptance command runs without a token.
 * It is its own file because `wake.test.ts` spawns `route`, which reaches `gh`, and the token-less acceptance job refused it.
 */
import { test, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMPACT_THRESHOLD_TOKENS } from "../../wake/fyi-delivery-and-limits.ts";
import { deliver as settlingDeliver } from "../../wake/fyi-queue.ts";
import { spawnableRole, spareLabelForRow, engineerRoles } from "../../wake/pull-request-spawn-orders.ts";
import { withSpareInstances, route } from "../../wake/exit-and-limits.ts";
import { spareInstances } from "../../wake/merge-queue-wait.ts";
import { endFinishedSpares } from "../../wake/ci-class-and-spares.ts";
import { readSpareCycles } from "../../wake/session-endings.ts";
import { consecutiveClean } from "../../wake/release-line-and-seats.ts";
import { isLiveSession, familyNumber, unknownSessionLabels, labelArmedPr, LIVE_SESSIONS, SPARE_FAMILIES }
  from "../../pulls/arm-pr-program.ts";
import { laneReason, runnerReason } from "../../row-claim/runner-rule.ts";
import { labelAfterCreate } from "../../pulls/pr-open.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";
import { claimRow, CLAIM_LABEL, STARTED_LABEL } from "../../row-claim-program.ts";
import { REPO } from "../../project/project-identity.ts";
import { startedPanes } from "../started-programs/started-pane.ts";
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { DeliverTo, HostMember, Restore, RowsRequest, SessionsFile } from "./wake-spare-family.test.types.ts";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());
/** A test that is not about the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};
/**
 * A transcript root that holds nothing: a per-row instance's order reads its own transcripts to decide `/compact`, and the default root is the host's real `~/.claude/projects`, so the verdict would depend on who has been working on the host.
 */
const NO_TRANSCRIPTS = join(tmpdir(), "a11y-3549-no-transcripts");
const deliver: typeof settlingDeliver = (...arguments_) => {
  const [orders, { agents, roster }, dependencies] = arguments_;
  return settlingDeliver(orders, { agents, roster }, { ...dependencies, sleep: noSettle, contextRoot: NO_TRANSCRIPTS });
};

const agents = (spec: Record<string, string>) =>
  Object.entries(spec).map(([label, status]) => ({ label, status }));
const STANDING = ["worker-capture", "worker-judge", "worker-tooling"];
const ROSTER_OF_EIGHT = [...STANDING, "worker-4", "worker-5", "worker-6", "worker-7", "worker-8"];
/** The real roster lists only the standing engineers: a spare that holds a process is found among the agents instead. */
const REAL_ROSTER = engineerRoles();
/**
 * The order for one ready row. A spare is named for its row, so an instance left running after a refused spawn is offered that row again, not another instance.
 */
const ROW_ORDER = {
  session: "engineers",
  cause: "ready-row-unclaimed",
  causeKey: "engineers/ready-row-unclaimed/2403",
  prompt: "Ready row #2403 is unclaimed. Claim it with `--session=<you>`.",
};
const SESSIONS_JSON = join(HOME_CHECKOUT, ".agent-org/roles/sessions.json");

/** A `herdr` that records every call and answers `workspace create` as the live org does. */
function recordingHerdr() {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    const answered = pane(arguments_);
    if (answered !== null) return answered;
    if (arguments_.join(" ").includes("workspace create")) {
      return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
    }
    return "{}";
  };
  return { run, said: (verb: string) => calls.map((c) => c.join(" ")).filter((s) => s.includes(verb)) };
}

test("#2403 ACCEPTANCE (1): with all eight addresses busy the spare is named for the row, not refused", () => {
  const busy = agents(Object.fromEntries(ROSTER_OF_EIGHT.map((r) => [r, "working"])));
  assert.deepEqual(spawnableRole(ROW_ORDER, busy, { roster: ROSTER_OF_EIGHT, drained: STANDING }), { role: "worker-2403" });
  const herdr = recordingHerdr();
  const got = deliver([ROW_ORDER], { agents: busy, roster: REAL_ROSTER }, { run: herdr.run });
  assert.deepEqual(got.sent, ["worker-2403 <- engineers/ready-row-unclaimed/2403 (STARTED sonnet/high)"]);
  assert.deepEqual(got.refused, []);
  assert.ok(herdr.said("workspace create")[0].includes("--label worker-2403 "));
});

test("#2403: a free counter number no longer decides the name -- worker-5 free, and the row is still worker-2403", () => {
  const spec = Object.fromEntries(ROSTER_OF_EIGHT.map((r) => [r, "working"]));
  delete spec["worker-5"];
  const gap = agents({ ...spec, "worker-9": "working" });
  assert.deepEqual(spawnableRole(ROW_ORDER, gap, { roster: ROSTER_OF_EIGHT, drained: STANDING }), { role: "worker-5" },
    "a roster that LISTS an absent spare still offers it first (the fixture shape; the real file lists none)");
  const realShape = agents({ ...Object.fromEntries(STANDING.map((r) => [r, "working"])), "worker-4": "working",
    "worker-6": "working", "worker-9": "working" });
  assert.deepEqual(spawnableRole(ROW_ORDER, realShape, { roster: REAL_ROSTER }), { role: "worker-2403" },
    "the real roster lists no spare, so the gap at worker-5 is not filled");
});

test("#2403: no count appears -- twenty busy spares still spawn, and the `ceiling` refusal text is gone", () => {
  const spares = Array.from({ length: 20 }, (_, i) => `worker-${i + 4}`);
  const busy = agents(Object.fromEntries([...STANDING, ...spares].map((r) => [r, "working"])));
  assert.deepEqual(spawnableRole(ROW_ORDER, busy, { roster: REAL_ROSTER }), { role: "worker-2403" });
  const source = moduleSource("wake.ts");
  assert.ok(!/that is the\s*"?\s*\+?\s*"?ceiling/.test(source) && !source.includes("adding one is `ceo`'s"),
    "the refusal that called the roster's size the ceiling no longer exists");
  assert.equal(spareLabelForRow({ row: 2403, families: [] }), null);
  assert.equal(spareLabelForRow({ row: 2403 }), "worker-2403");
  assert.ok(SPARE_FAMILIES.length === 1, "the positive control: the real file declares a family, so the case above is the fixture's");
});

test("#2403 (3): an order for a row that is NOT claimable still yields no instance", () => {
  const busy = agents(Object.fromEntries(ROSTER_OF_EIGHT.map((r) => [r, "working"])));
  const herdr = recordingHerdr();
  const got = deliver([ROW_ORDER], { agents: busy, roster: REAL_ROSTER }, { run: herdr.run, claimable: () => "held (#2324)" });
  assert.deepEqual(herdr.said("workspace create"), [], "a held, blocked, lane-locked or fleet-gated row starts nothing");
  assert.deepEqual(got.sent, []);
  assert.match(got.refused[0], /held \(#2324\)/, "and the refusal says why");
  const control = recordingHerdr();
  assert.equal(deliver([ROW_ORDER], { agents: busy, roster: REAL_ROSTER }, { run: control.run, claimable: () => null }).sent.length, 1);
});

test("#2403: ONE spawn per tick still holds, and an instance that exists is OFFERED the order before another starts", () => {
  const busy = agents(Object.fromEntries(STANDING.map((r) => [r, "working"])));
  const herdr = recordingHerdr();
  const second = { ...ROW_ORDER, causeKey: "engineers/ready-row-unclaimed/2404" };
  const got = deliver([ROW_ORDER, second], { agents: busy, roster: REAL_ROSTER }, { run: herdr.run });
  assert.equal(herdr.said("agent start").length, 1, "MAX_SPAWNS_PER_TICK is untouched");
  assert.deepEqual(got.sent, ["worker-2403 <- engineers/ready-row-unclaimed/2403 (STARTED sonnet/high)"]);

  const idle = agents({ ...Object.fromEntries(STANDING.map((r) => [r, "working"])), "worker-12": "idle" });
  assert.deepEqual(withSpareInstances(REAL_ROSTER, idle), [...REAL_ROSTER, "worker-12"]);
  assert.deepEqual(route("engineers", idle, { roster: withSpareInstances(REAL_ROSTER, idle) }), { label: "worker-12" });
  const refused = agents({ ...Object.fromEntries(STANDING.map((r) => [r, "working"])), "worker-2403": "idle" });
  const offered = recordingHerdr();
  assert.deepEqual(deliver([ROW_ORDER], { agents: refused, roster: REAL_ROSTER }, { run: offered.run }).sent,
    ["worker-2403 <- engineers/ready-row-unclaimed/2403 (no clear)"]);
  assert.deepEqual(offered.said("workspace create"), []);
  const notNamedForIt = recordingHerdr();
  assert.deepEqual(deliver([ROW_ORDER], { agents: idle, roster: REAL_ROSTER }, { run: notNamedForIt.run }).sent,
    ["worker-2403 <- engineers/ready-row-unclaimed/2403 (STARTED sonnet/high)"]);
  assert.deepEqual(notNamedForIt.said("worker-12"), [], "and nothing was said to the instance that is for no row");
  assert.deepEqual(withSpareInstances([], agents({ "worker-10": "idle", "worker-9": "idle", ceo: "idle" })),
    ["worker-9", "worker-10"]);
});

/** Names INSIDE the family, the largest of them spelled every way a reader could mishandle. */
const IN_FAMILY = ["worker-4", "worker-9", "worker-10", "worker-11", "worker-99", "worker-1000"];
/**
 * Names OUTSIDE it: below `from`, a second spelling, another prefix, and not a number. An assertion that a name is accepted proves nothing beside a reader that accepts everything, so every reader is also asked for these.
 */
const OUTSIDE = ["worker-3", "worker-0", "worker-09", "worker-04", "worker-", "worker-9x", "worker-4.5",
  "worker--5", "worker-capture-9", "workers-9", "worker-fleet", "worker-<n>", "Worker-9"];

test("#2403 ACCEPTANCE (2): the family predicate accepts every number from 4 and refuses the rest", () => {
  for (const name of IN_FAMILY) assert.ok(isLiveSession(name), `${name} is a member`);
  for (const name of OUTSIDE) assert.ok(!isLiveSession(name), `${name} is not`);
  assert.equal(familyNumber("worker-11"), 11);
  assert.equal(familyNumber("worker-3"), null);
  assert.ok(LIVE_SESSIONS.every((s) => isLiveSession(s)));
  assert.ok(!isLiveSession("dispatcher"));
  const file = JSON.parse(readFileSync(SESSIONS_JSON, "utf8")) as SessionsFile;
  assert.equal(file.live.filter((entry) => entry.family !== undefined).length, SPARE_FAMILIES.length);
});

const armed = (label: string) => {
  const pull = armRowFor(label);
  const errors: string[] = [];
  const restore = captureConsoleErrors(errors);
  try {
    const { refused } = labelArmedPr({ number: "9001", repo: "org/repo", prBody: "Closes #2403\n" });
    return { refused, edited: pull.labels.includes(label), errors };
  } finally {
    restore();
    forgetActivation();
  }
};

function armRowFor(label: string) {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = "org/repo";
  world.rows.set(2403, fakeRow(world, 2403, { labels: [label] }));
  const pull = fakePull(world, 9001);
  substituteCodeHost(host);
  return pull;
}

function captureConsoleErrors(errors: string[]): Restore {
  const original = console.error;
  console.error = (line: string) => { errors.push(line); };
  return () => { console.error = original; };
}

function assertArmingRefused(got: ReturnType<typeof armed>, name: string): void {
  assert.deepEqual([got.refused, got.edited], [true, false], `${name} is refused and nothing is applied`);
  assert.match(got.errors.join("\n"), /every worker-<n> for n from 4/, "and the refusal names the family it would have accepted");
}

test("#2403 ACCEPTANCE (2), reader 1 -- arm-pr's live check: `session:worker-<n>` arms the PR, `session:worker-3` does not", () => {
  for (const name of ["worker-4", "worker-9", "worker-11"]) {
    const got = armed(`session:${name}`);
    assert.deepEqual([got.refused, got.edited], [false, true], `${name} labels the PR`);
  }
  for (const name of ["worker-3", "worker-09"]) assertArmingRefused(armed(`session:${name}`), name);
});

test("#2403 ACCEPTANCE (2), reader 2 -- the unknown-label check", () => {
  assert.deepEqual(unknownSessionLabels(IN_FAMILY.map((n) => `session:${n}`)), []);
  assert.deepEqual(unknownSessionLabels(OUTSIDE.map((n) => `session:${n}`)).map((u) => u.label),
    OUTSIDE.map((n) => `session:${n}`), "every outside name is reported, not dropped");
  assert.ok(unknownSessionLabels(["session:worker-3"]).every((u) => u.retired === false),
    "and an unknown name is not told it was retired by the Org Reset");
});

test("#2403 ACCEPTANCE (2), reader 3 -- laneReason: a lane naming a family member reserves the row; one naming a non-member reserves nothing", () => {
  const reason = laneReason(["ready", "lane:worker-9"], "worker-5");
  assert.ok(reason?.includes("worker-9's lane"), "worker-9 is a live owner, so the row is its lane's");
  assert.equal(laneReason(["ready", "lane:worker-9"], "worker-9"), null, "and the owner itself proceeds");
  for (const name of OUTSIDE) {
    assert.equal(laneReason(["ready", `lane:${name}`], "worker-5"), null,
      `${name} names no session, so a lane for it reserves nothing (a reservation nobody can claim is a stuck row)`);
  }
});

test("#2403 ACCEPTANCE (2), reader 4 -- runnerReason compares the label to the asking session and reads no roster", () => {
  for (const runner of ["worker-9", "worker-31", "worker-tooling"]) {
    assert.equal(runnerReason(["ready", `runner:${runner}`], runner), null, `${runner} may take its own row`);
    assert.match(String(runnerReason(["ready", `runner:${runner}`], "worker-5")), /reserved for/,
      `${runner}'s row is refused to another session`);
  }
  assert.match(String(runnerReason(["ready", "runner:worker-3"], "worker-9")), /reserved for worker-3/,
    "a name outside the family is still just a string: nobody but that name takes it");
});

test("#2403: pr-open labels a PR opened from a family member's tree, and not one from a non-member's", () => {
  const arguments_ = ["--head", "agent/x-2403"];
  assert.deepEqual(labelAfterCreate("create", arguments_, { owner: "worker-9", branch: null }),
    [["fake-label", "session:worker-9", "", "--head", "agent/x-2403"]], "the label step the code host builds for `session:<name>` (its real argument list is plugins/github/rows/pulls/pullwork-rows.test.ts)");
  assert.deepEqual(labelAfterCreate("create", arguments_, { owner: "worker-3", branch: null }), []);
});

/**
 * A run function that must never be called: a claim that reaches GitHub through its run fails the test.
 * @param command the command the claim tried to run
 */
const noGh = (command: string): string => { throw new Error(`a claim reached \`${command}\` through its run: GitHub is the code host's`); };

test("#2403: `row-claim` creates `session:worker-<n>` before adding it, so the first use of an address never fails", () => {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.rows.set(2403, fakeRow(host.rowsWorld, 2403, { title: "A row", labels: [], body: "## Region\n\nNo file declared here.\n\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\nTRUE ALREADY\n", onBoard: true }));
  const asked: string[] = [];
  const watched = Object.fromEntries(Object.entries(host.rows!).map(([name, member]) => [name, typeof member === "function" ? (...arguments_: unknown[]) => {
      const request = (arguments_[0] ?? {}) as RowsRequest;
      if (name === "ensureLabelIn" && request.name === "session:worker-12") asked.push("created");
      if (name === "setRowLabels" && request.labels?.includes("session:worker-12")) asked.push("added");
      return (member as HostMember).apply(host.rows, arguments_);
    } : member]));
  substituteCodeHost({ ...host, rows: watched as unknown as typeof host.rows });
  const got = claimRow(2403, "worker-12", { run: noGh as never, moveStatus: () => ({ moved: true }), branch: "agent/x-2403" });
  assert.equal(got.claimed, true);
  assert.deepEqual(asked, ["created", "added"], "created, then added");
  assert.ok(host.rowsWorld.labelsCreated.includes("session:worker-12"), "and created for the row's repository");
  assert.deepEqual([...host.rowsWorld.rows.get(2403)!.labels].toSorted(compareCodeUnits), [CLAIM_LABEL, "session:worker-12", STARTED_LABEL].toSorted(compareCodeUnits), "the row carries the claim, the session's label and started");
});

const T0 = Date.UTC(2026, 8, 24, 12, 0, 0);
const HOUR = 3_600_000;

function assertFamilyEndsLikeFour(directory: string): void {
  const fourCycle = endedCycle("worker-4", join(directory, "four"));
  const elevenCycle = endedCycle("worker-11", join(directory, "eleven"));
  assert.equal(fourCycle.closed.length, 1);
  assert.equal(elevenCycle.closed.length, 1, "the family member's workspace is closed");
  assert.deepEqual(elevenCycle.got.ended.map((c) => c.role), ["worker-11"]);
}

function assertLedgersAlike(four: string, eleven: string): void {
  const [lineFour] = readSpareCycles(four);
  const [lineEleven] = readSpareCycles(eleven);
  assert.deepEqual(Object.keys(lineEleven).toSorted(compareCodeUnits), Object.keys(lineFour).toSorted(compareCodeUnits), "the same fields");
  assert.deepEqual(JSON.parse(JSON.stringify(lineEleven).replaceAll("worker-11", "worker-4")), lineFour,
    "and the same values apart from the address, which the `why` names too");
  assert.deepEqual(consecutiveClean(readSpareCycles(eleven)), { run: 1, empty: false });
  assert.deepEqual(consecutiveClean([...readSpareCycles(four), ...readSpareCycles(eleven)]),
    { run: 2, empty: false }, "#1950's count continues across the family");
}

/**
 * One instance that finished its row, ended the way `wake-spare-teardown.test.ts` ends `worker-4`.
 * @param label the address the instance holds
 * @param ledger the file its cycle line is appended to
 */
function endedCycle(label: string, ledger: string) {
  const listed = agents({ [label]: "idle", "worker-tooling": "idle" });
  const closed: string[] = [];
  const run = (arguments_: string[]) => {
    const said = arguments_.join(" ");
    if (said.endsWith("workspace list")) {
      return JSON.stringify({ result: { workspaces: listed.map((a, i) => ({ label: a.label,
        workspace_id: `w${i}`, agent_status: a.status })) } });
    }
    if (said.includes("workspace close")) closed.push(said);
    return "{}";
  };
  const got = endFinishedSpares(listed, {
    spares: spareInstances(listed), registry: { [label]: { spawnedAt: T0 - 5 * HOUR, rows: [2403] } }, now: T0, run,
    heldRows: () => [], rowState: () => "CLOSED", worktrees: () => [],
    record: (c: unknown) => writeFileSync(ledger, `${JSON.stringify(c)}\n`, { flag: "a" }), warn: () => {},
  } as never);
  return { got, closed };
}

test("#2403 ACCEPTANCE (3): `endFinishedSpares` ends worker-11 as it ends worker-4, and both ledger lines read back alike", () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-family-"));
  try {
    assertFamilyEndsLikeFour(directory);
    assertLedgersAlike(join(directory, "four"), join(directory, "eleven"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("#2403 (3) POSITIVE CONTROL: a standing engineer and a number below the family are never ended", () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-family-"));
  try {
    const ledger = join(directory, "ledger");
    for (const label of ["worker-tooling", "worker-3"]) {
      const got = endedCycle(label, ledger);
      assert.deepEqual([got.closed, got.got.ended], [[], []], `${label} is not a spare`);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * Whether `deliverTo` made herdr see a `/compact` while `$HOME` holds that transcript.
 * @param deliverTo runs one delivery against the herdr run function it is given
 */
function compactsFromHostTranscript(deliverTo: DeliverTo): boolean {
  const home = overThresholdHome();
  const realHome = swapHome(home);
  const calls = callsDuringDelivery(deliverTo, home, realHome);
  return calls.some((call) => call.includes("/compact"));
}

function swapHome(home: string): string | undefined {
  const realHome = process.env.HOME;
  process.env.HOME = home;
  return realHome;
}

function callsDuringDelivery(deliverTo: DeliverTo, home: string, realHome: string | undefined): string[] {
  const calls: string[] = [];
  try {
    deliverTo((arguments_) => { calls.push(arguments_.join(" ")); return "{}"; });
    return calls;
  } finally {
    process.env.HOME = realHome;
    rmSync(home, { recursive: true, force: true });
  }
}

/** A transcript under `$HOME/.claude/projects` that says `worker-2403`'s last turn read more than the compact threshold. */
function overThresholdHome(): string {
  const home = mkdtempSync(join(tmpdir(), "a11y-3549-home-"));
  mkdirSync(join(home, ".claude", "projects", "p"), { recursive: true });
  writeFileSync(join(home, ".claude", "projects", "p", "t.jsonl"), `${[
    JSON.stringify({ type: "user", message: { role: "user", content: "You are `worker-2403`, an org session in this repository." } }),
    JSON.stringify({ type: "assistant", message: { id: "m1", model: "claude-opus-5",
      usage: { input_tokens: 5, cache_read_input_tokens: COMPACT_THRESHOLD_TOKENS + 1, cache_creation_input_tokens: 0, output_tokens: 12 } } }),
  ].join("\n")}\n`);
  return home;
}


/** The live seats of a standing crew, with the spare `worker-2403` idle among them. */
const seatsWithIdleSpare = () => agents({ ...Object.fromEntries(STANDING.map((r) => [r, "working"])), "worker-2403": "idle" });

test("#3549 THE WRAPPER DOES NOT READ THE HOST'S TRANSCRIPTS: an over-threshold transcript under $HOME is not acted on, and IS through the default", () => {
  assert.equal(compactsFromHostTranscript((run) => deliver([ROW_ORDER], { agents: seatsWithIdleSpare(), roster: REAL_ROSTER }, { run })), false, "the wrapper's empty root: nothing to compact");
  assert.equal(compactsFromHostTranscript((run) => settlingDeliver([ROW_ORDER], { agents: seatsWithIdleSpare(), roster: REAL_ROSTER }, { run, sleep: noSettle })), true,
    "POSITIVE CONTROL: the default root WOULD have read it, so the line above is the wrapper's doing and not an unreadable fixture");
});
