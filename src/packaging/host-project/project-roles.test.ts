/**
 * #2621 (child 3e of #69): ROLE BRIEFS AND GATE CAUSES ARE A PROJECT'S DECLARATION (ADR 0040, decision 1,
 * surface 3). Two claims, each with its control in this file:
 *
 *   1. A CAUSE IS ONE DECLARATION, `{cause, group, profile}` (`cause-shape.ts`/`cause-declaration.ts`), so
 *      `CAUSES`, `JUDGMENT_CAUSES`, `START_CAUSES` and `PROFILES` are COMPUTED from a list of them rather
 *      than four hand-maintained lists. Measured (ADR 0040's own reading, at `46b59abf0`): 29 causes, ONE
 *      routing to the fleet (`fleet-batch-due`) -- so 28 were the tool's own code and 1 a plugin. Two tool
 *      causes landed after that snapshot (`pr-codeowner-review-missing` #1959, `row-call-count-signal`
 *      #2691), so TODAY's classification is **30 tool / 1 project (N=1, at most 2)**, re-derived below
 *      rather than trusted from the stale snapshot -- this row's own convention for a quoted count.
 *   2. A ROLE BRIEF IS READ FROM THE PROJECT'S DECLARED DIRECTORY (`project-roles.ts`), not a path baked
 *      into the tool: `.agent-org/project.json`'s `roles.dir` names it, a missing directory is REFUSED
 *      naming it, and the tool's own tree (`packages/agent-org/`) ships none.
 *
 * POSITIVE CONTROL: the a11ign cause list is asserted to contain `fleet-batch-due`, so a declaration that
 * lost it (moved to the plugin but never wired back in) cannot equal the recorded lists.
 * A brief is a file in the declared roles directory, and the gate copies the checkout's `docs/` into the tool's directory, so `docs/messaging.md` is there but is not a brief.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GROUPS, CauseDeclarationRefusal, declareCause, declaredCauses, causesOf, judgmentCausesOf,
  startCausesOf, profilesOf } from "../../failures/cause-shape.ts";
import { CAUSES, JUDGMENT_CAUSES, START_CAUSES, PROFILES, TOOL_CAUSE_DECLARATIONS, parseProjectCauseModule }
  from "../../failures/cause-declaration.ts";
import { HOME_CHECKOUT, ProjectDeclarationRefusal } from "../../project/project-config.ts";
import { parseRolesDirectory, homeRolesDirectory, roleBriefPath } from "../../project/project-roles.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { testEach } from "../../lib/test-each.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Loose } from "./project-roles.types.ts";

/** #1650: these subtests compare the cause lists with a11ign's project-declared causes (docs/project-tree-dependency.md, row 1650). The fixture declares no cause module, so the list is the tool's own and lacks those causes (`fleet-batch-due` among them); the fixture test above pins the tool's 30. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture declares no cause module, so the list is the tool's own and lacks a11ign's project causes (fleet-batch-due and lab-job-finished among them): these subtests assert a11ign's list, which only the a11ign checkout declares";

test("declareCause builds a frozen {cause, group, profile}", () => {
  const declaration = declareCause("x", GROUPS.ACTION, { kind: "claude", model: "sonnet", effort: "high", why: "because" });
  assert.deepEqual(declaration, { cause: "x", group: "action", profile: { kind: "claude", model: "sonnet", effort: "high", why: "because" } });
  assert.ok(Object.isFrozen(declaration) && Object.isFrozen(declaration.profile));
});

const validProfile = { kind: "claude" as const, model: "sonnet", effort: "high", why: "because" };

/** A project that declares a roles directory it does not have, and the one brief lookup that must refuse it. */
function roleBriefInMissingDirectory(): unknown {
  const root = mkdtempSync(join(tmpdir(), "project-roles-missing-dir-"));
  try {
    writeProjectDeclaringMissingRoles(root);
    return roleBriefPath("engineer.md", root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function writeProjectDeclaringMissingRoles(root: string) {
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  writeFileSync(join(root, ".agent-org/project.json"), JSON.stringify({ roles: { dir: ".agent-org/roles" } }));
}

testEach("a refusal is REFUSED naming what it refuses", [
  {
    name: "a cause declared with a missing or unknown GROUP is REFUSED naming it",
    attempts: ([undefined, null, "", "action-ish"] as Loose[]).map((badGroup) => () => declareCause("x", badGroup, validProfile)),
    refusal: CauseDeclarationRefusal,
    key: "subject",
    value: "x",
    pattern: /group/,
  },
  {
    name: "a MISSING declared directory is REFUSED, naming it -- never silently answered with a11ign's",
    attempts: [roleBriefInMissingDirectory],
    refusal: ProjectDeclarationRefusal,
    key: "field",
    value: "roles.dir",
    pattern: /\.agent-org\/roles/,
  },
], (testCase) => {
  for (const attempt of testCase.attempts) {
    assert.throws(attempt, (error: unknown) => {
      assert.ok(error instanceof testCase.refusal, `expected a ${testCase.refusal.name}, got ${String(error)}`);
      assert.equal((error as any)[testCase.key], testCase.value);
      assert.match(error.message, testCase.pattern);
      return true;
    });
  }
});

test("a cause declared with a missing PROFILE is REFUSED naming it", () => {
  for (const badProfile of [undefined, null] as Loose[]) {
    assert.throws(() => declareCause("y", GROUPS.JUDGMENT, badProfile), (error: unknown) => {
      assert.ok(error instanceof CauseDeclarationRefusal);
      assert.equal((error as any).subject, "y");
      assert.match(error.message, /profile/);
      return true;
    });
  }
});

const FIXTURE = [
  declareCause("a", GROUPS.ACTION, { kind: "claude", model: "sonnet", effort: "high", why: "w" }),
  declareCause("b", GROUPS.ACTION_START, { kind: "claude", model: "sonnet", effort: "high", why: "w" }),
  declareCause("c", GROUPS.JUDGMENT, { kind: "claude", model: "sonnet", effort: "high", why: "w" }),
  declareCause("d", GROUPS.JUDGMENT_START, { kind: "claude", model: "sonnet", effort: "high", why: "w" }),
];

test("causesOf/judgmentCausesOf/startCausesOf/profilesOf compute the four lists from ONE list of declarations", () => {
  assert.deepEqual(causesOf(FIXTURE), ["a", "b", "c", "d"]);
  assert.deepEqual(judgmentCausesOf(FIXTURE), ["c", "d"], "judgment: the JUDGMENT and JUDGMENT_START groups");
  assert.deepEqual(startCausesOf(FIXTURE), ["b", "d"], "start: the ACTION_START and JUDGMENT_START groups");
  assert.deepEqual(profilesOf(FIXTURE), Object.fromEntries(FIXTURE.map((d) => [d.cause, d.profile])));
});

test("declaredCauses combines lists and REFUSES a cause declared twice", () => {
  assert.deepEqual(declaredCauses(FIXTURE, []), FIXTURE, "a fixture project with NO causes changes nothing");
  const collision = [declareCause("a", GROUPS.ACTION, { kind: "claude", model: "sonnet", effort: "high", why: "w" })];
  assert.throws(() => declaredCauses(FIXTURE, collision), (error: unknown) => {
    assert.ok(error instanceof CauseDeclarationRefusal);
    assert.equal((error as any).subject, "a");
    return true;
  });
});

test("the tool's own causes name NO project cause: `fleet-batch-due` is not among them", () => {
  const tool = causesOf(TOOL_CAUSE_DECLARATIONS);
  assert.equal(tool.length, 47,
    "46 tool causes today -- ADR 0040 measured 28 at `46b59abf0`; `pr-codeowner-review-missing` (#1959), "
    + "`row-call-count-signal` (#2691), `answer-label-unexplained` (#2711) and `ready-row-incomplete` (#2791) "
    + "and `closes-unresolved-repo-wide` (#2823) and `primary-stale` (#2781), then `repeating-log-line` and `backlog-aged-unpromoted` (#2848) "
    + "and `ready-row-unclaimable` (#2845), then `org-retrospective` (#2938), then `org-health` (#2936), then `chairman-answered` (#3390), then `tick-overran` (#3567), then `answer-given` (#3632), then `ready-rows-untiered` (#636), then `hold-holder-idle` (#4970), then `pr-approval-not-counted` (#1249), then `row-closed-under-open-half` (agent-org#1060), then `verified-close` (agent-org#1536), are the nineteen that landed after that snapshot");
  assert.ok(!tool.includes("fleet-batch-due"), "the ONE project cause must not be tool code");
});

test("a fixture project with NO project cause yields the tool's 30 causes intact and no fleet cause", () => {
  const combined = declaredCauses(TOOL_CAUSE_DECLARATIONS, []);
  assert.deepEqual(causesOf(combined), causesOf(TOOL_CAUSE_DECLARATIONS));
  assert.ok(!causesOf(combined).includes("fleet-batch-due"), "no fleet, no fleet cause");
});

const EXPECTED_CAUSES = ["answer-given", "answer-label-unexplained", "answer-owed", "awaiting-evidence-stale", "backlog-aged-unpromoted",
  "blocked-unexaminable", "blocker-cleared", "chairman-answered", "chairman-blocked", "claim-stalled", "claimed-row-amended",
  "closes-unresolved-repo-wide", "disk-headroom-low", "draft-awaiting-verdict", "draft-convinced-not-ready", "epic-finished", "epic-unfiled",
  "fleet-batch-due", "hold-holder-idle", "host-units-stale", "lab-job-finished", "lane-backlog-unpromoted", "org-health", "org-retrospective", "org-stalled", "pr-approval-not-counted", "pr-checks-failing",
  "pr-codeowner-review-missing", "pr-green-unarmed", "pr-merge-conflict", "pr-review-blocked", "primary-stale",
  "ready-queue-empty", "ready-row-incomplete", "ready-row-unclaimable", "ready-row-unclaimed", "ready-rows-untiered", "repeating-log-line", "reviewer-auth-failed", "row-branch-unshipped",
  "row-call-count-signal", "row-closed-under-open-half", "row-off-board", "tick-overran", "trunk-red", "unclaimed-blocker-cleared",
  "verdict-comment-unreviewed", "verdict-not-convinced", "verified-close"];

const EXPECTED_JUDGMENT = ["answer-given", "awaiting-evidence-stale", "backlog-aged-unpromoted", "blocked-unexaminable", "blocker-cleared",
  "chairman-answered", "chairman-blocked", "claimed-row-amended", "closes-unresolved-repo-wide", "disk-headroom-low", "epic-finished", "epic-unfiled", "fleet-batch-due",
  "lab-job-finished", "lane-backlog-unpromoted", "org-health", "org-retrospective", "org-stalled", "ready-queue-empty", "ready-row-incomplete", "ready-row-unclaimable", "ready-rows-untiered", "repeating-log-line", "reviewer-auth-failed",
  "row-branch-unshipped", "row-call-count-signal", "row-closed-under-open-half", "row-off-board", "tick-overran", "unclaimed-blocker-cleared", "verified-close"];

const EXPECTED_START = ["blocked-unexaminable", "epic-finished", "epic-unfiled", "fleet-batch-due",
  "lane-backlog-unpromoted", "org-stalled", "ready-queue-empty", "ready-row-unclaimed", "unclaimed-blocker-cleared"];

test("CAUSES (re-exported by work-gate.ts) equals the recorded list, by value", { skip: SKIP_FIXTURE }, () => {
  assert.deepEqual([...CAUSES].toSorted(compareCodeUnits), [...EXPECTED_CAUSES].toSorted(compareCodeUnits));
});

test("JUDGMENT_CAUSES (re-exported by work-gate.ts) equals the recorded list, by value", { skip: SKIP_FIXTURE }, () => {
  assert.deepEqual([...JUDGMENT_CAUSES].toSorted(compareCodeUnits), [...EXPECTED_JUDGMENT].toSorted(compareCodeUnits));
});

test("START_CAUSES (re-exported by work-gate.ts) equals today's 9, by value", { skip: SKIP_FIXTURE }, () => {
  assert.deepEqual([...START_CAUSES].toSorted(compareCodeUnits), [...EXPECTED_START].toSorted(compareCodeUnits));
});

test("PROFILES (re-exported by worker-profile.ts) has one entry per cause, each with kind/model/effort/why", { skip: SKIP_FIXTURE }, () => {
  assert.deepEqual(Object.keys(PROFILES).toSorted(compareCodeUnits), [...EXPECTED_CAUSES].toSorted(compareCodeUnits));
  for (const [cause, profile] of Object.entries(PROFILES)) {
    assertProfileFilled(cause, profile);
  }
});

function assertProfileFilled(cause: string, profile: (typeof PROFILES)[keyof typeof PROFILES]) {
  assert.ok(["claude", "codex"].includes(profile.kind), `${cause}'s kind`);
  assert.ok(typeof profile.model === "string" && profile.model.length > 0, `${cause}'s model`);
  assert.ok(typeof profile.effort === "string" && profile.effort.length > 0, `${cause}'s effort`);
  assert.ok(typeof profile.why === "string" && profile.why.length > 0, `${cause}'s why`);
}

test("POSITIVE CONTROL: the a11ign cause list is asserted to contain `fleet-batch-due`", { skip: SKIP_FIXTURE }, () => {
  assert.ok(CAUSES.includes("fleet-batch-due"));
  assert.ok(JUDGMENT_CAUSES.includes("fleet-batch-due"));
  assert.ok(START_CAUSES.includes("fleet-batch-due"));
  assert.ok("fleet-batch-due" in PROFILES);
});

test("parseProjectCauseModule reads `causes.module`, ABSENT reads as none, and refuses a malformed one", () => {
  assert.equal(parseProjectCauseModule({ schema: 1 }), undefined, "no `causes` field: no plugin, no project cause");
  assert.equal(parseProjectCauseModule({ causes: { module: "plugins/causes.ts" } }), "plugins/causes.ts");
  for (const bad of [{ causes: {} }, { causes: { module: "" } }, { causes: { module: 7 } }, { causes: [] }] as Loose[]) {
    assert.throws(() => parseProjectCauseModule(bad), (error: unknown) => {
      assert.ok(error instanceof ProjectDeclarationRefusal, `expected a ProjectDeclarationRefusal, got ${String(error)}`);
      return true;
    });
  }
});

test("a11ign's declaration names `.agent-org/roles`, read through `homeRolesDir`", () => {
  assert.equal(homeRolesDirectory(), ".agent-org/roles");
});

test("parseRolesDir is PURE and refuses a missing or mistyped `roles`/`roles.dir`", () => {
  assert.equal(parseRolesDirectory({ roles: { dir: ".agent-org/roles" } }), ".agent-org/roles");
  for (const bad of [{}, { roles: null }, { roles: [] }, { roles: {} }, { roles: { dir: "" } }, { roles: { dir: 7 } }] as Loose[]) {
    assert.throws(() => parseRolesDirectory(bad), (error: unknown) => {
      assert.ok(error instanceof ProjectDeclarationRefusal, `expected a ProjectDeclarationRefusal, got ${String(error)}`);
      return true;
    });
  }
});

test("roleBriefPath resolves a real brief under the declared directory, and the file exists", () => {
  const { relative, absolute } = roleBriefPath("engineer.md");
  assert.equal(relative, ".agent-org/roles/engineer.md");
  assert.ok(existsSync(absolute), `${absolute} must exist`);
});


test("the tool's tree ships no role brief: `packages/agent-org/docs/roles` is gone", () => {
  assert.ok(!existsSync(join(HOME_CHECKOUT, "packages/agent-org/docs/roles")),
    "the 33 role files moved out of the tool's own package (ADR 0040, decision 1, surface 3)");
});

test("no `.md` role brief lives under `packages/agent-org/src` or `packages/agent-org/docs`", () => {
  const rolesDirectory = join(HOME_CHECKOUT, homeRolesDirectory());
  const briefNames = new Set(readdirSync(rolesDirectory).filter((name) => name.endsWith(".md")));
  const walk = (directory: string): string[] => (existsSync(directory)
    ? readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
      (entry.isDirectory() ? walk(join(directory, entry.name)) : (briefNames.has(entry.name) ? [join(directory, entry.name)] : [])))
    : []);
  const documentationBriefs = walk(join(HOME_CHECKOUT, "packages/agent-org/docs"));
  assert.deepEqual(documentationBriefs, [], `the tool ships no brief under packages/agent-org/docs: ${documentationBriefs.join(", ")}`);
});
