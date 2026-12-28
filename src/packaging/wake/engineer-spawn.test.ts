import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { spawnInvocation } from "../../ticket-mode/reviewer-gate/reviewer-invocation.ts";
import { engineerRoles } from "../../ticket-mode/seat-prompt/delivered-text.ts";
import type { LiveSessionsFile, SpawnedInvocation } from "./engineer-spawn.types.ts";
import { refusalText } from "./stand-ins-fixture.ts";

function spawned(got: unknown): SpawnedInvocation {
  assert.ok(got && typeof got === "object" && "args" in got, `expected a spawn, got ${JSON.stringify(got)}`);
  return got as SpawnedInvocation;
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
  const arguments_: string[] = spawned(spawnInvocation({ cause: "ready-row-unclaimed" }, "e", { pane: "p" })).args;
  const separator = arguments_.indexOf("--");
  assert.ok(separator > 0, "no `--` separator");
  assert.ok(arguments_.slice(separator).includes("--model"), "the model flag must fall AFTER the separator");
  assert.ok(!arguments_.slice(0, separator).includes("--model"), "nothing agent-bound may precede the separator");
  assert.equal(arguments_[arguments_.indexOf("--kind") + 1], "claude", "herdr must be told which product to start");
});

const REAL_ROSTER = engineerRoles();

/** #1604: this subtest reads the live roster in the project's `.agent-org/roles/sessions.json` (docs/project-tree-dependency.md, row 1604). It skips where the project's roster is not a11ign's, and runs wherever the tracked `packages/` tree is present. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "this reads the project's live engineer roster, which the fixture project does not hold as a11ign's own: it asserts a11ign's roster, which only the a11ign checkout carries";

test("#2279 / #2505: the roster is sessions.json's engineer addresses -- NONE since the standing three retired -- and the spares are one FAMILY", { skip: SKIP_FIXTURE }, () => {
  assert.deepEqual(REAL_ROSTER, [],
    "#2505: the three standing engineers are retired, so no address is listed and every engineer is a spare");
  const live = (JSON.parse(readFileSync(
    join(HOME_CHECKOUT, ".agent-org/roles/sessions.json"), "utf8",
  )) as LiveSessionsFile).live;
  const families = live.filter((s) => s.family !== undefined);
  assert.equal(families.length, 1, "#2403: ONE entry says `worker-<n>` for n from 4 is a spare engineer role");
  assert.deepEqual([families[0].role, families[0].spare, families[0].brief, families[0].family],
    ["engineer", true, ".agent-org/roles/engineer.md", { prefix: "worker-", from: 4 }],
    "a spare is an address, but every engineer address is briefed by the shared engineer brief");
  assert.equal(REAL_ROSTER.length, live.filter((s) => s.role === "engineer" && s.family === undefined).length,
    "no engineer address in the file is missing from what `wake` offers work to");
});

afterEach(() => forgetActivation());
