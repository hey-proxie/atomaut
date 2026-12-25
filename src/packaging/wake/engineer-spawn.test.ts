// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_DELIVERIES } from "../../wake/fyi-delivery-and-limits.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { isLiveSession } from "../../pulls/arm-pr.ts";
import { spawnInvocation, spawnableRole, isPilotOrder, MAX_SPAWNS_PER_TICK, engineerRoles, rosterFrom } from "../../wake/pull-request-spawn-orders.ts";
import { CLEAR_SETTLE_MS } from "../../wake/fyi-queue.ts";
import { SPAWN_CAUSES } from "../../wake/exit-and-limits.ts";
import { AUTOCOMPACT_WINDOW_TOKENS, PER_ROW_DISALLOWED_TOOLS, WORKER_SETTINGS_PATH } from "../../worker-profile.ts";
import { hostConfigPath } from "../../host/host-config.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { deliver, agents, ROSTER, refusalText, recordingHerdr, ROW_ORDER } from "./stand-ins-fixture.ts";

function spawned(got: unknown): { args: string[]; profile: { kind: string; model: string; effort: string } } {
  assert.ok(got && typeof got === "object" && "args" in got, `expected a spawn, got ${JSON.stringify(got)}`);
  return got as { args: string[]; profile: { kind: string; model: string; effort: string } };
}

test("spawnInvocation builds a herdr start command carrying the cause's model and effort", () => {
  const got = spawnInvocation({ cause: "draft-awaiting-verdict" }, "reviewer-1630", { pane: "w7:t1" });
  assert.deepEqual(spawned(got).args, [
    "--session", "org", "agent", "start", "reviewer-1630", "--kind", "codex", "--pane", "w7:t1",
    "--", "-m", "gpt-5.6-luna", "-c", 'model_reasoning_effort="medium"',
    "-c", 'approval_policy="never"', "-c", 'sandbox_mode="workspace-write"']);
});

test("spawnInvocation REFUSES a cause with no profile -- it never picks a tier on its own", () => {
  const got = spawnInvocation({ cause: "something-new" }, "w", { pane: "p" });
  assert.match(refusalText(got), /cannot choose a worker for this order/);
  assert.match(refusalText(got), /no profile for cause "something-new"/);
});

test("spawnInvocation passes an operator override through to the spawned worker", () => {
  const got = spawnInvocation({ cause: "ready-row-unclaimed" }, "eng-1", { pane: "w3:t1", override: { effort: "max" } });
  assert.ok(spawned(got).args.join(" ").includes("--effort max"));
  assert.ok(spawned(got).args.includes("claude"), "an engineer is a claude worker");
  assert.equal(spawned(got).profile.effort, "max");
});

test("the `--` separator is present, or herdr eats the agent's flags as its own", () => {
  const args: string[] = spawned(spawnInvocation({ cause: "ready-row-unclaimed" }, "e", { pane: "p" })).args;
  const sep = args.indexOf("--");
  assert.ok(sep > 0, "no `--` separator");
  assert.ok(args.slice(sep).includes("--model"), "the model flag must fall AFTER the separator");
  assert.ok(!args.slice(0, sep).includes("--model"), "nothing agent-bound may precede the separator");
  assert.equal(args[args.indexOf("--kind") + 1], "claude", "herdr must be told which product to start");
});

/** Nobody is running: every engineer role is absent from herdr's workspace list. */
const NOBODY = agents({ ceo: "working", "product-manager": "working" });

test("#1952 ACCEPTANCE: deliver STARTS a process when no engineer exists, and the order reaches it", () => {
  const herdr = recordingHerdr();
  const recorded: string[] = [];
  const got = deliver([ROW_ORDER], { agents: NOBODY, roster: ROSTER }, { run: herdr.run, record: (k) => recorded.push(k) });

  assert.deepEqual(herdr.said("workspace create"),
    [`--session org workspace create --label worker-capture --no-focus --env DBUS_SESSION_BUS_ADDRESS=disabled: --env GH_CONFIG_DIR=/home/agent/workers/gh --env ATOMAUT_HOST=${hostConfigPath()}`],
    "the pane comes from a workspace created for the role, and `--no-focus` keeps the tick off the display");
  assert.deepEqual(herdr.said("agent start"),
    ["--session org agent start worker-capture --kind claude --pane wB:p1 -- --model sonnet --effort high "
      + `--dangerously-skip-permissions --disallowedTools ${PER_ROW_DISALLOWED_TOOLS.join(",")} --autocompact `
      + `${AUTOCOMPACT_WINDOW_TOKENS} --settings ${WORKER_SETTINGS_PATH}`],
    "the pane id is the one `workspace create` just answered with, and the model/effort are the CAUSE's -- "
    + "the standing six carry neither, which is the argument only spawning answers (#1950, correction 3)");
  assert.equal(herdr.said("agent prompt").length, 1, "the started process is given the order");
  assert.ok(herdr.said("agent prompt")[0].includes("You are `worker-capture`"),
    "addressed() is the same line a standing session gets -- a spawned one must not be told less");
  assert.deepEqual(got.sent, ["worker-capture <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.deepEqual(got.refused, []);
  assert.deepEqual(recorded, ["engineers/ready-row-unclaimed/2131"],
    "a delivered order is a spent causeKey however it was delivered, or the next tick starts another one");
});

test("#1952: the name is a LIVE ADDRESS, because `session:<name>` is an address arm-pr refuses off-list", () => {
  const herdr = recordingHerdr();
  deliver([ROW_ORDER], { agents: NOBODY, roster: [] }, { run: herdr.run });
  const name = herdr.said("agent start")[0].split(" ")[4];
  assert.equal(name, "worker-2131", "named for the row, never a pick");
  assert.ok(isLiveSession(name), `the started name must be a live address; ${name} is not`);
  assert.ok(!isLiveSession("eng-2131"), "the positive control: an address off the roster and off the family is refused");
  assert.ok(!isLiveSession("worker-capture"), "and a retired standing name is refused too (#2505)");
});

test("#1952: a session that is FREE is still prompted, never replaced by a fresh process", () => {
  const herdr = recordingHerdr();
  const free = agents({ "worker-capture": "working", "worker-judge": "idle", "worker-tooling": "working" });
  const got = deliver([ROW_ORDER], { agents: free, roster: ROSTER }, { run: herdr.run });
  assert.deepEqual(herdr.said("workspace create"), [], "beside the standing path means route is asked FIRST");
  assert.deepEqual(got.sent, ["worker-judge <- engineers/ready-row-unclaimed/2131"],
    "and the standing delivery is unchanged -- no STARTED clause, because nothing was started");
  assert.equal(herdr.said("/clear").length, 1, "a standing session is still cleared before its order");
});

test("#1952: a STARTED process is not cleared -- there is nothing in it to clear", () => {
  const herdr = recordingHerdr();
  deliver([ROW_ORDER], { agents: NOBODY, roster: ROSTER }, { run: herdr.run });
  assert.deepEqual(herdr.said("/clear"), [],
    "a process two seconds old has only its own prefix, and `/clear` costs a prompt, a wait and "
    + `${CLEAR_SETTLE_MS}ms of settle to reach a floor the spawn started at`);
});

function assertNonPilotCauseRefused(cause: string | undefined, busy: ReturnType<typeof agents>) {
  const herdr = recordingHerdr();
  const got = deliver([{ ...ROW_ORDER, cause }], { agents: busy, roster: ROSTER }, { run: herdr.run });
  assert.deepEqual(herdr.said("workspace create"), [], `"${cause}" is not a pilot cause`);
  assert.deepEqual(got.refused, [`${ROW_ORDER.causeKey}: no engineer is idle (worker-capture=working, `
    + "worker-judge=working, worker-tooling=working)"],
    "an order that was never a candidate must not have a sentence about spawning added to its refusal");
}

function assertBusyRoleNotLent(status: string) {
  const held = agents({ "worker-capture": status, "worker-judge": status, "worker-tooling": status });
  assert.deepEqual(spawnableRole(ROW_ORDER, held, { roster: ROSTER }), { role: "worker-2131" });
  const herdr = recordingHerdr();
  assert.deepEqual(deliver([ROW_ORDER], { agents: held, roster: ROSTER }, { run: herdr.run }).sent,
    ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.deepEqual(herdr.said("workspace create").filter((line) => /--label worker-(capture|judge|tooling) /.test(line)), [],
    `a ${status} role's label is not reused`);
}

test("#1952: only the pilot's cause may start a process, and any other refusal is left WORDED AS IT WAS", () => {
  const busy = agents({ "worker-capture": "working", "worker-judge": "working", "worker-tooling": "working" });
  for (const cause of ["pr-checks-failing", "blocker-cleared", undefined]) {
    assertNonPilotCauseRefused(cause, busy);
  }
  assert.deepEqual([...SPAWN_CAUSES], ["ready-row-unclaimed"], "one cause: the pilot, not the mechanism");
});

test("#1952: an order addressed to a NAMED session never starts one, whatever its cause", () => {
  const herdr = recordingHerdr();
  const named = { ...ROW_ORDER, session: "orchestrator" };
  const got = deliver([named], { agents: agents({ orchestrator: "working" }), roster: ROSTER }, { run: herdr.run });
  assert.deepEqual(herdr.said("workspace create"), []);
  assert.deepEqual(got.refused, [`${ROW_ORDER.causeKey}: "orchestrator" is working`],
    "a lane-owned ready row is one session's work; the pilot is the engineer POOL");
  assert.equal(isPilotOrder(named), false);
  assert.equal(isPilotOrder(ROW_ORDER), true);
});

test("#1952: a busy, blocked or agentless role's ADDRESS is never lent to a second process", () => {
  for (const status of ["working", "blocked", "unknown"]) {
    assertBusyRoleNotLent(status);
  }
  assert.deepEqual(spawnableRole(ROW_ORDER, NOBODY, { roster: ROSTER }), { role: "worker-capture" });
});

const STANDING = ["worker-capture", "worker-judge", "worker-tooling"];

/**
 * The spare addresses a fixture holds a process under. The real family is open-ended (`worker-<n>`, n from 4), so this names only the ones the fixtures use.
 */
const SPARES = ["worker-4", "worker-5", "worker-6", "worker-7", "worker-8"];

const REAL_ROSTER = engineerRoles();

/** #1604: this subtest reads the live roster in the project's `.agent-org/roles/sessions.json` (docs/project-tree-dependency.md, row 1604). It skips where the project's roster is not a11ign's, and runs wherever the tracked `packages/` tree is present. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "this reads the project's live engineer roster, which the fixture project does not hold as a11ign's own: it asserts a11ign's roster, which only the a11ign checkout carries";

test("#2279 / #2505: the roster is sessions.json's engineer addresses -- NONE since the standing three retired -- and the spares are one FAMILY", { skip: SKIP_FIXTURE }, () => {
  assert.deepEqual(REAL_ROSTER, [],
    "#2505: the three standing engineers are retired, so no address is listed and every engineer is a spare");
  const live = (JSON.parse(readFileSync(
    join(HOME_CHECKOUT, ".agent-org/roles/sessions.json"), "utf8",
  )) as { live: { name: string; role: string; brief: string | null; spare?: boolean;
    family?: { prefix: string; from: number } }[] }).live;
  const families = live.filter((s) => s.family !== undefined);
  assert.equal(families.length, 1, "#2403: ONE entry says `worker-<n>` for n from 4 is a spare engineer role");
  assert.deepEqual([families[0].role, families[0].spare, families[0].brief, families[0].family],
    ["engineer", true, ".agent-org/roles/engineer.md", { prefix: "worker-", from: 4 }],
    "a spare is an address, but every engineer address is briefed by the shared engineer brief");
  assert.equal(REAL_ROSTER.length, live.filter((s) => s.role === "engineer" && s.family === undefined).length,
    "no engineer address in the file is missing from what `wake` offers work to");
});

test("#2279: `wake` offers work to the file's roster by default, and `--roster` still overrides it", () => {
  assert.deepEqual(rosterFrom(["node", "wake.ts"]), REAL_ROSTER,
    "the default was a typed list of the standing three, so a role added to the file was never offered work");
  assert.deepEqual(rosterFrom(["node", "wake.ts", "--roster=worker-judge, worker-4"]), ["worker-judge", "worker-4"]);
});

function assertRosterFollowsFile(path: string) {
  writeSessionsFile(path);
  const expected = ["zed-spare", "alpha-engineer", "worker-judge"];

  assert.deepEqual(engineerRoles(path), expected, "file order, engineers only");
  assert.deepEqual(rosterFrom(["node", "wake.ts"], path), expected, "the default follows the file it is handed");
  assert.deepEqual(rosterFrom(["node", "wake.ts", "--roster=worker-4"], path), ["worker-4"],
    "`--roster` still wins over the file");
  assert.notDeepEqual(expected, REAL_ROSTER, "the fixture differs from the real roster, or it proves nothing");
}

function writeSessionsFile(path: string) {
  writeFileSync(path, JSON.stringify({ live: [
    { name: "zed-spare", role: "engineer" },
    { name: "an-orchestrator", role: "orchestrator" },
    { name: "alpha-engineer", role: "engineer" },
    { name: "a-reviewer", role: "reviewer" },
    { name: "worker-judge", role: "engineer" },
  ] }));
}

test("#2279: the roster FOLLOWS THE FILE it is given -- names, order and role filter all come from it", () => {
  const dir = mkdtempSync(join(tmpdir(), "wake-roster-"));
  try {
    assertRosterFollowsFile(join(dir, "sessions.json"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2279 ACCEPTANCE: with all three standing engineers WORKING, `deliver` STARTS a process under worker-<row>", () => {
  const herdr = recordingHerdr();
  const standingBusy = agents(Object.fromEntries(STANDING.map((r) => [r, "working"])));
  const got = deliver([ROW_ORDER], { agents: standingBusy, roster: REAL_ROSTER }, { run: herdr.run });

  assert.deepEqual(herdr.said("workspace create"),
    [`--session org workspace create --label worker-2131 --no-focus --env DBUS_SESSION_BUS_ADDRESS=disabled: --env GH_CONFIG_DIR=/home/agent/workers/gh --env ATOMAUT_HOST=${hostConfigPath()}`]);
  assert.equal(herdr.said("agent start").length, 1);
  assert.ok(herdr.said("agent start")[0].startsWith("--session org agent start worker-2131 --kind claude "));
  assert.deepEqual(got.sent, ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.deepEqual(got.refused, []);
});

test("#2279 / #2469: a counter-named spare holding a process does not move the NEXT one's name -- it is the row's", () => {
  const herdr = recordingHerdr();
  const held = agents({ ...Object.fromEntries(STANDING.map((r) => [r, "working"])), "worker-4": "working" });
  const got = deliver([ROW_ORDER], { agents: held, roster: REAL_ROSTER }, { run: herdr.run });
  assert.deepEqual(got.sent, ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
});

test("#2403: every address held, INCLUDING worker-4 to worker-8, starts worker-<row> -- there is no ceiling to refuse at", () => {
  const herdr = recordingHerdr();
  const everyone = agents(Object.fromEntries([...REAL_ROSTER, ...SPARES].map((r) => [r, "working"])));
  const got = deliver([ROW_ORDER], { agents: everyone, roster: REAL_ROSTER }, { run: herdr.run });

  assert.deepEqual(got.sent, ["worker-2131 <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.deepEqual(got.refused, []);
  assert.equal(herdr.said("workspace create").length, 1);
  assert.ok(herdr.said("workspace create")[0].includes("--label worker-2131 "));
});

test("#1952: at most one process per tick, and the second order says so rather than going quiet", () => {
  const herdr = recordingHerdr();
  const second = { ...ROW_ORDER, causeKey: "engineers/ready-row-unclaimed/2132" };
  const got = deliver([ROW_ORDER, second], { agents: NOBODY, roster: ROSTER }, { run: herdr.run });
  assert.equal(MAX_SPAWNS_PER_TICK, 1);
  assert.equal(herdr.said("agent start").length, 1, "a partial roster read must not start the whole roster");
  assert.deepEqual(got.sent, ["worker-capture <- engineers/ready-row-unclaimed/2131 (STARTED sonnet/high)"]);
  assert.deepEqual(got.refused, [`${second.causeKey}: no engineer is idle (worker-capture=working, `
    + "worker-judge=absent, worker-tooling=absent), and this tick has already started 1 "
    + "(MAX_SPAWNS_PER_TICK is 1)"]);
  assert.ok(got.refused[0].includes("worker-capture=working"),
    "the process just started is WORKING, not a free engineer the same tick may hand a second row to -- "
    + "it is not in the agent list this tick read, so `deliver` has to add it");
});

test("#1952 TEARDOWN: a refused `agent start` closes the workspace it opened, and says which", () => {
  const herdr = recordingHerdr((said) => said.includes("agent start"));
  const got = deliver([ROW_ORDER], { agents: NOBODY, roster: ROSTER }, { run: herdr.run });
  assert.deepEqual(herdr.said("workspace close"), ["--session org workspace close wB"],
    "an abandoned pane carries the ROLE's label and reports `agent_status: unknown`, which WAKEABLE "
    + "excludes and spawnableRole refuses -- so leaving it removes that engineer from the org for good");
  assert.deepEqual(got.sent, []);
  assert.match(got.refused[0], /herdr refused to start "worker-capture" \(herdr: refused\)/);
  assert.ok(!got.refused[0].includes("stack frame nobody needs"), "the excerpt is the first line only");
  assert.match(got.refused[0], /the workspace it opened \(wB\) was closed/);
});

test("#1952 TEARDOWN: a workspace naming no pane is closed too, and an unparseable answer is refused", () => {
  const paneless = (args: string[]) => args.join(" ").includes("workspace create")
    ? JSON.stringify({ result: { workspace: { workspace_id: "wB" } } }) : "{}";
  const calls: string[][] = [];
  const got = deliver([ROW_ORDER], { agents: NOBODY, roster: ROSTER }, { run: (args) => { calls.push(args); return paneless(args); } });
  assert.match(got.refused[0], /named no pane/);
  assert.ok(calls.some((c) => c.join(" ") === "--session org workspace close wB"),
    "an unreadable answer is the one case where the thing to clean up is the thing we cannot describe");
  assert.deepEqual(got.sent, []);
});

test("#1952 TEARDOWN: a close that FAILS is reported, never swallowed -- it needs a hand", () => {
  const herdr = recordingHerdr((said) => said.includes("agent start") || said.includes("workspace close"));
  const got = deliver([ROW_ORDER], { agents: NOBODY, roster: ROSTER }, { run: herdr.run });
  assert.equal(herdr.said("workspace close").length, 1, "the close was attempted");
  assert.match(got.refused[0], /could NOT be closed/);
  assert.match(got.refused[0], /close it by hand, or that role reads `unknown`/);
  assert.deepEqual(got.sent, []);
});

test("#1952: a started process whose PROMPT is refused is left running, and the cause stays unspent", () => {
  const herdr = recordingHerdr((said) => said.includes("agent prompt"));
  const recorded: string[] = [];
  const got = deliver([ROW_ORDER], { agents: NOBODY, roster: ROSTER }, { run: herdr.run, record: (k) => recorded.push(k) });
  assert.deepEqual(herdr.said("workspace close"), [],
    "it is a healthy idle session under a roster label -- closing it throws away a working engineer");
  assert.deepEqual(recorded, [], "an unrecorded causeKey is re-offered, and the ordinary route will place it");
  assert.match(got.refused[0], /herdr refused the prompt to "worker-capture"/);
});

test("#1952: the capped cause still reaches MAX_DELIVERIES rather than starting a process forever", () => {
  const herdr = recordingHerdr();
  const counts = new Map([[ROW_ORDER.causeKey, MAX_DELIVERIES]]);
  const got = deliver([ROW_ORDER], { agents: NOBODY, roster: ROSTER }, { run: herdr.run, counts });
  assert.deepEqual(herdr.said("workspace create"), [],
    "the stuck cap is read BEFORE the target, so a cause nobody acts on cannot spend a process a tick");
  assert.equal(got.stuck.length, 1);
});

afterEach(() => forgetActivation());
