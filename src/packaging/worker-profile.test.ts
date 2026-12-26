/**
 * `packages/agent-org/src/worker-profile.ts` -- which model and effort a wake order's CAUSE deserves.
 *
 * THE TESTS THAT MATTER HERE ARE THE REFUSALS AND THE POLICY TIE. A routing table is trivial code whose
 * defects are all in what it does with a case nobody listed: an unknown cause that silently becomes
 * opus/xhigh restores the spend the table exists to end, and one that silently becomes haiku/low gives
 * hard work to a tier that cannot do it. Both hide, so the refusal is pinned in both directions.
 * A Claude model named for the reviewer would fail at start, since `codex -m sonnet` does not resolve.
 * A rule in a prompt is only a sentence, and this org has repeatedly failed to keep one by habit, so the tests pin it in code.
 * Taking a question away from a worker must never widen what it may do: the sandbox stays when the prompts go.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { workGateSource } from "../lib/source-reading/work-gate-source.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { Profile, Refusal, SpawnInvocation } from "./worker-profile.types.ts";
import { readLoadedRules } from "./documentation/rules-files.ts";
import { trackedTopLevelDirectories } from "../specs/region-paths.ts";
import { PROFILES, EFFORTS, MODELS, profileFor, agentArguments, AUTOCOMPACT_WINDOW_TOKENS,
  AUTO_COMPACT_TRIGGER_MARGIN_TOKENS, MEASURED_FRESH_WORKER_BASE_TOKENS, PER_ROW_DISALLOWED_TOOLS,
  WORKER_SETTINGS_PATH }
  from "../worker-profile.ts";

/** A `why` shorter than this is a label, not an argument. */
const MIN_WHY_CHARS = 40;

/**
 * The policy is `.claude/rules/agent-practices.md`'s, ruled for subagents and applied here to whole workers. The routing-policy test
 * asserts the tie rather than the wording, so relaxing the rule to allow opus by default shows up there.
 */
const PRACTICES = readLoadedRules();

/**
 * The gate is a MODULE SET (`work-gate.ts` and the files under `work-gate/`), read through the helper, so a cause moved between its modules stays in this population.
 * A file that builds gate orders and is left off this list hides its causes: the scan reads fewer causes than the gate emits, so the test goes red, or, once the text has moved, passes by absence.
 */
const GATE = [workGateSource(), ...["work-gate/pr-orders.ts", "work-gate/lab-job-orders.ts", "trunk/trunk-red.ts", "claims/claim-stall.ts",
  "ticks/repeating-lines.ts",
  "org-health.ts",
  "org-retro.ts",
  "work-gate/row-call-count-orders.ts",
  "pulls/pr-hold-state.ts",
  "ticks/work-tick-health.ts"]
  .map((f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8"))].join("\n");

/**
 * The two shapes `profileFor` and `spawnInvocation` return, and narrowing that ASSERTS rather than casts.
 * @param got what `profileFor` or `spawnInvocation` returned
 */
function refusalOf(got: Profile | Refusal | SpawnInvocation): Refusal {
  assert.ok("refusal" in got, `expected a refusal, got ${JSON.stringify(got)}`);
  return got as Refusal;
}
function profileOf(got: Profile | Refusal): Profile {
  assert.ok(!("refusal" in got), `expected a profile, got ${JSON.stringify(got)}`);
  return got as Profile;
}


/**
 * THE CONTROL ON THE WHOLE TABLE. Every other test here reads `PROFILES`, so an empty one would pass
 * them all having routed nothing -- and this file's subject is precisely that nothing is left unrouted.
 */
/** #1650: these subtests read the routing table's causes against a11ign's project declaration and its `.claude/rules/agent-practices.md` (docs/project-tree-dependency.md, row 1650). The fixture declares no cause module, so a11ign's project causes are absent from PROFILES; and its `.claude/rules` carries no agent-practices.md, so the policy text is not there to read. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture declares no cause module, so a11ign's project causes (lab-job-finished among them) are absent from PROFILES; and its .claude/rules has no agent-practices.md to read the policy from";

test("every cause work-gate can actually emit has a profile, and nothing else does", { skip: SKIP_FIXTURE }, () => {
  const emitted = GATE.matchAll(/cause: "([a-z-]+)"/g).map((m) => m[1]).toArray().toSorted(compareCodeUnits);
  assert.ok(emitted.length > 0, "read no causes out of work-gate.ts -- this guard cannot see its population");
  assert.ok(emitted.includes("trunk-red"), "and it must have read the second emitter, `trunk-red.ts`, too");
  assert.ok(emitted.includes("claim-stalled"), "and the third, `claim-stall.ts` (#2470), whose orders are built beside its reading");
  assert.ok(emitted.includes("pr-checks-failing"), "and the fourth, `work-gate/pr-orders.ts` (#2542), which now holds every pull-request order");
  assert.ok(emitted.includes("lab-job-finished"), "and the fifth, `work-gate/lab-job-orders.ts` (#2729), whose cause is declared by a11ign's plugin");
  assert.ok(emitted.includes("org-retrospective"), "and the sixth, `org-retro.ts` (#2938), whose order is built beside the numbers it carries");
  assert.ok(emitted.includes("tick-overran"), "and the seventh, `work-tick-health.ts` (#3567), built by the tick and not the gate");
  assert.deepEqual(Object.keys(PROFILES).toSorted(compareCodeUnits), [...new Set(emitted)].toSorted(compareCodeUnits),
    "a cause work-gate emits with no profile refuses at run time, and a profile for a cause that no "
    + "longer exists is a routing decision nothing will ever read");
});

test("an unknown cause is REFUSED, never defaulted -- both defaults hide", () => {
  const got = profileFor("some-cause-nobody-listed");
  assert.ok("refusal" in got, "defaulting an unknown cause is how opus-everywhere came back last time");
  assert.match(refusalOf(got).refusal, /no profile for cause "some-cause-nobody-listed"/);
  assert.match(refusalOf(got).refusal, /Known causes: /,
    "the refusal must name what IS known, or the person hitting it cannot act on it");
});

test("the routing policy this table implements is still the one in agent-practices.md", { skip: SKIP_FIXTURE }, () => {
  assert.match(PRACTICES, /`model="sonnet"` for analysis and judgment over gathered material/);
  assert.match(PRACTICES, /`model="opus"` only for multi-step reasoning that a cheaper tier has measurably got wrong/);
});

test("no CLAUDE worker starts on opus -- reserved for a measured failure that has not happened", () => {
  for (const [cause, profile] of Object.entries(PROFILES)) {
    if (profile.kind !== "claude") continue;
    assert.notEqual(profile.model, "opus",
      `${cause} starts on opus, which agent-practices reserves for a cheaper tier MEASURABLY getting it `
      + "wrong; if that measurement now exists, cite the run in the profile's `why` and change this test");
  }
});

function assertEffortIsOwn(cause: string, profile: (typeof PROFILES)[string]) {
  const allowed = (EFFORTS as unknown as Record<string, readonly string[]>)[profile.kind];
  assert.ok(allowed, `${cause}: "${profile.kind}" is not an agent kind with a known effort vocabulary`);
  assert.ok(allowed.includes(profile.effort),
    `${cause}: "${profile.effort}" is not valid for ${profile.kind} (${allowed.join(", ")})`);
  if (profile.kind === "claude") {
    assert.ok(MODELS.includes(profile.model) || profile.model.includes("-"),
      `${cause}: "${profile.model}" is not a claude alias or full id`);
  }
}

test("every profile names an effort ITS OWN product accepts -- the two vocabularies differ", () => {
  for (const [cause, profile] of Object.entries(PROFILES)) {
    assertEffortIsOwn(cause, profile);
  }
});

test("the reviewer cause is a CODEX worker, because the reviewer sessions are codex", () => {
  assert.equal(PROFILES["draft-awaiting-verdict"].kind, "codex");
  assert.equal(PROFILES["ready-row-unclaimed"].kind, "claude");
});

test("a codex worker keeps its SANDBOX -- only the approval prompt is turned off", () => {
  const arguments_ = agentArguments({ kind: "codex", model: "gpt-5.6-luna", effort: "medium" }).join(" ");
  assert.match(arguments_, /approval_policy="never"/, "a spawned worker must never stop to ask");
  assert.match(arguments_, /sandbox_mode="workspace-write"/, "the host chose a sandbox; spawning must not drop it");
  assert.doesNotMatch(arguments_, /bypass-approvals-and-sandbox/,
    "that flag removes the sandbox as well as the prompts, which is not what non-interactive means");
});

test("every profile carries a WHY, because the number without the reason is how this drifts back", () => {
  for (const [cause, profile] of Object.entries(PROFILES)) {
    assert.ok(profile.why && profile.why.length > MIN_WHY_CHARS,
      `${cause} has no substantive reason recorded; a tier with no argument attached is one nobody can `
      + "challenge, and the last setting that had no argument cost a weekly allowance in three days");
  }
});

test("an operator override is applied and MARKED, so a run's tier is never silently not the table's", () => {
  const got = profileFor("ready-row-unclaimed", { model: "opus", effort: "max" });
  assert.deepEqual({ model: profileOf(got).model, effort: profileOf(got).effort },
    { model: "opus", effort: "max" });
  assert.match(profileOf(got).why, /\[OVERRIDDEN\]/,
    "an overridden run must say so, or the table gets blamed for a choice it did not make");
});

test("a malformed override is refused rather than passed to the CLI", () => {
  assert.match(refusalOf(profileFor("draft-awaiting-verdict", { effort: "ludicrous" })).refusal,
    /effort "ludicrous" is not one of/);
  assert.match(refusalOf(profileFor("ready-row-unclaimed", { model: "gpt5" })).refusal,
    /is not a known claude alias/);
});

test("a FULL model id is allowed through, since the CLI takes those too", () => {
  const got = profileFor("ready-row-unclaimed", { model: "claude-sonnet-5" });
  assert.equal(profileOf(got).model, "claude-sonnet-5");
});

test("agentArgs spells each product's flags its own way", () => {
  assert.deepEqual(agentArguments({ kind: "claude", model: "sonnet", effort: "high" }),
    ["--model", "sonnet", "--effort", "high", "--dangerously-skip-permissions",
      "--disallowedTools", PER_ROW_DISALLOWED_TOOLS.join(","), "--autocompact", String(AUTOCOMPACT_WINDOW_TOKENS),
      "--settings", WORKER_SETTINGS_PATH]);
  assert.deepEqual(agentArguments({ kind: "codex", model: "gpt-5.6-luna", effort: "medium" }),
    ["-m", "gpt-5.6-luna", "-c", 'model_reasoning_effort="medium"',
     "-c", 'approval_policy="never"', "-c", 'sandbox_mode="workspace-write"']);
});

test("the per-row disallowed-tools list strips cost, not judgment, and keeps Agent", () => {
  assert.ok(PER_ROW_DISALLOWED_TOOLS.every((t) => !t.includes("(")),
    "every entry must be a BARE tool name -- a scoped rule like `Bash(rm *)` leaves the definition loaded");
  assert.ok(!PER_ROW_DISALLOWED_TOOLS.includes("Agent"),
    "Agent stays available: agent-practices.md's own routing rule (haiku to gather, sonnet to digest) is "
    + "a real remedy for a worker's own context growth, and engineer.md directs spawned engineers to use it");
  for (const must of ["Artifact", "SendFeedback", "Workflow", "ReportFindings", "ListAgents"]) {
    assert.ok(PER_ROW_DISALLOWED_TOOLS.includes(must), `${must} is one of the five #2750 adds`);
  }
});

/**
 * The floor is this test's own, not `worker-profile.ts`'s `MIN_WORKING_ROOM_TOKENS`, because asserting against that constant would make the headroom test tautological.
 * 100,000 is about 4.5 times the ~22k of working room that thrashed.
 */
const MIN_ACCEPTABLE_HEADROOM_TOKENS = 100_000;

test("the autocompact window clears the measured base plus real working room, not just a bare number (#2717 regression)", () => {
  const claude = agentArguments({ kind: "claude", model: "sonnet", effort: "high" });
  const window = Number(claude[claude.indexOf("--autocompact") + 1]);
  const trigger = window - AUTO_COMPACT_TRIGGER_MARGIN_TOKENS;
  const headroom = trigger - MEASURED_FRESH_WORKER_BASE_TOKENS;
  assert.ok(headroom >= MIN_ACCEPTABLE_HEADROOM_TOKENS,
    `--autocompact ${window} leaves only ${headroom} tokens of headroom once Claude Code's own `
    + `~${AUTO_COMPACT_TRIGGER_MARGIN_TOKENS}-token compaction margin and a fresh worker's own `
    + `~${MEASURED_FRESH_WORKER_BASE_TOKENS}-token base are cleared -- a single large file read can `
    + "thrash on that little room (#2717 regression, worker-2623: 139 compactions, 5.4 hours)");

  const codex = agentArguments({ kind: "codex", model: "gpt-5.6-luna", effort: "medium" });
  assert.ok(!codex.includes("--autocompact"), "codex is a different product and carries no such flag");
});

test("the pane form launches a per-row Claude worker with --autocompact 200000 (#4180)", () => {
  const claude = agentArguments({ kind: "claude", model: "sonnet", effort: "high" });
  assert.equal(claude[claude.indexOf("--autocompact") + 1], "200000");
  assert.equal(AUTOCOMPACT_WINDOW_TOKENS, 200_000);
  assert.notEqual(claude[claude.indexOf("--autocompact") + 1], "300000");
});

test("an effort valid for one product is REFUSED for the other", () => {
  assert.match(refusalOf(profileFor("draft-awaiting-verdict", { effort: "xhigh" })).refusal,
    /not one of minimal, low, medium, high for a codex worker/);
  assert.match(refusalOf(profileFor("ready-row-unclaimed", { effort: "minimal" })).refusal,
    /not one of low, medium, high, xhigh, max for a claude worker/);
});

test("no spawned worker of EITHER product can stop and ask a human", () => {
  const claude = agentArguments({ kind: "claude", model: "sonnet", effort: "high" });
  assert.ok(claude.includes("--disallowedTools")
    && claude[claude.indexOf("--disallowedTools") + 1].split(",").includes("AskUserQuestion"),
    "a Claude worker that can raise a menu can block the whole session on a human");

  const codex = agentArguments({ kind: "codex", model: "gpt-5.6-luna", effort: "medium" }).join(" ");
  assert.match(codex, /approval_policy="never"/, "codex's half of the same rule, already in place");

  assert.match(codex, /sandbox_mode="workspace-write"/);
});
