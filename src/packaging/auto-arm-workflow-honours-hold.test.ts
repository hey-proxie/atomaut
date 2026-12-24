// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh a11ign/a11ign#3867: this file runs the workflow's arming step with `gh` replaced by a stub first on PATH, so it never reaches GitHub and holds no token. Without this the acceptance job refuses the row's own command for the `gh` it spawns.
/**
 * #3867: THE ARMING STEP MUST NOT ARM A PULL REQUEST THAT CARRIES A `hold:` LABEL.
 *
 * `auto-arm-sweep.ts` and `arm-pr.ts` both read `armabilityOf` (src/pulls/pr-hold-state.ts) and refuse a held PR. The workflow's arming step, the path that
 * fires first, once ran `gh pr merge --auto` on the event alone (measured on a11ign/agent-org#311: armed eight seconds after `ready_for_review`, hold on).
 * Since 2026-12-05 the one arming step is `arm-approved`'s (every pull-request event reaches it through `relay`), and it reads the labels from the pull
 * request itself, never from the event, so a hold lifted after the event is seen as lifted and one added after it is seen as held.
 *
 * The job runs no checkout and must stay that way (`arm-pr.ts`'s header), so it cannot import the predicate and mirrors its prefix in jq. A mirror that
 * nothing compares drifts, so this file RUNS the step's own `run:` text as the runner would (`bash -e`, the step's `env:` resolved by hand) and ties the
 * prefix to `HOLD_PREFIX`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { parse as parseYaml } from "yaml";
import { fileURLToPath } from "node:url";
import { HOLD_PREFIX } from "../pulls/pr-hold-state.ts";
import { skipUnlessProgram } from "../lib/needs-program.ts";

const NEEDS_JQ = skipUnlessProgram("jq", "auto-arm.yml's arming step runs it");

/** The workflow under test, found from this file and not the working directory, because HOME_CHECKOUT refuses anything outside a declared project. */
const WORKFLOW = fileURLToPath(new URL("../../.github/workflows/auto-arm.yml", import.meta.url));

type Step = { name?: string, env?: Record<string, string>, run?: string };

type Outcome = { status: number | null, stdout: string, writes: string[] };

/** The stub `gh`: `pr view` answers an approved, open, same-repository pull request against main carrying the labels in `$PR_JSON`; the stack read answers "not stacked" and the timeline read a pull request nobody holds; everything else is a write and is recorded. */
const GH_STUB = `#!/bin/sh
case "$1 $2" in
  "pr view") printf '%s\\n' "$PR_JSON"; exit 0;;
  "api -H") exit 0;;
  "api graphql") printf '%s\\n' '{"data":{"repository":{"pullRequest":{"headRefOid":"abc","timelineItems":{"nodes":[]}}}}}'; exit 0;;
esac
printf '%s\\n' "$*" >> "$GH_RECORD"
`;

/**
 * Run `arm-approved`'s arming step for an approved PR carrying `labels`, with the stub for `gh`.
 * The `${{ }}` expressions in its env belong to the runner, so they are left out and supplied here; the minted token only has to exist, since the stub never checks it.
 */
function runArmStep(labels: string[]): Outcome {
  const dir = mkdtempSync(join(tmpdir(), "auto-arm-hold-"));
  try {
    return runArmStepIn(dir, labels);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runArmStepIn(dir: string, labels: string[]): Outcome {
  const record = join(dir, "gh-calls");
  writeFileSync(join(dir, "gh"), GH_STUB);
  chmodSync(join(dir, "gh"), 0o755);
  const step = armStep();
  const pr = { state: "OPEN", baseRefName: "main", isCrossRepository: false, reviewDecision: "APPROVED", isDraft: false, labels: labels.map((name) => ({ name })), headRefOid: "abc" };
  const result = spawnSync("bash", ["-e", "-c", step.run ?? ""], {
    cwd: dir,
    encoding: "utf8",
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      ...Object.fromEntries(Object.entries(step.env ?? {}).filter(([, v]) => !String(v).includes("${{"))),
      GH_TOKEN: "minted",
      PULL_REQUEST: "311",
      REPOSITORY: "a11ign/agent-org",
      PR_JSON: JSON.stringify(pr),
      GH_RECORD: record,
    },
  });
  const writes = existsSync(record) ? readFileSync(record, "utf8").split("\n").filter(Boolean) : [];
  return { status: result.status, stdout: result.stdout + result.stderr, writes };
}

function armStep(): Step {
  const doc = parseYaml(readFileSync(WORKFLOW, "utf8")) as { jobs: Record<string, { steps: Step[] }> };
  const step = (doc.jobs["arm-approved"]?.steps ?? []).find((s) => (s.run ?? "").includes("gh pr merge"));
  assert.ok(step, "arm-approved must still have a step that runs `gh pr merge`");
  return step;
}

test("a PR carrying hold:<session> is not armed: nothing written, a line naming the hold, exit 0", { skip: NEEDS_JQ }, () => {
  const out = runArmStep(["lane:any", "hold:worker-1"]);
  assert.equal(out.status, 0, `a refusal is a DONE, not a red step:\n${out.stdout}`);
  assert.deepEqual(out.writes, [], "a held PR must not be written to");
  assert.match(out.stdout, /leaving #311 .* untouched/);
  assert.match(out.stdout, /held by hold:worker-1/, "the line names the hold");
});

test("every holder is named when a PR carries several holds", { skip: NEEDS_JQ }, () => {
  const out = runArmStep(["hold:worker-1", "hold:ceo"]);
  assert.deepEqual(out.writes, []);
  assert.match(out.stdout, /hold:worker-1, hold:ceo/);
});

test("a PR with no hold: label is armed exactly once, with --auto --merge", { skip: NEEDS_JQ }, () => {
  const out = runArmStep(["lane:any", "session:worker-1"]);
  assert.equal(out.status, 0, out.stdout);
  assert.deepEqual(out.writes, ["pr merge 311 --repo a11ign/agent-org --auto --merge"]);
});

test("a PR with no labels at all is armed (the positive control: the skip is not unconditional)", { skip: NEEDS_JQ }, () => {
  assert.equal(runArmStep([]).writes.length, 1);
});

test("a label that merely CONTAINS hold does not hold", { skip: NEEDS_JQ }, () => {
  for (const label of ["on-hold", "holdout", "hold", "lane:hold:x", "Hold:worker-1"]) {
    const out = runArmStep([label]);
    assert.equal(out.writes.length, 1, `${label} is not a ${HOLD_PREFIX} label, so it must not stop arming:\n${out.stdout}`);
  }
});

test("a label name is data, never shell: a hostile hold: label neither runs nor arms", { skip: NEEDS_JQ }, () => {
  const out = runArmStep(['hold:x"; echo INJECTED; "', "hold:$(echo INJECTED)"]);
  assert.deepEqual(out.writes, []);
  assert.ok(!/^INJECTED/m.test(out.stdout), `a label reached the shell:\n${out.stdout}`);
});

test("DRIFT: the workflow's prefix IS HOLD_PREFIX, and the labels are read from the pull request, not pasted from the event", () => {
  const step = armStep();
  assert.equal(step.env?.HOLD_PREFIX, HOLD_PREFIX, "auto-arm.yml's HOLD_PREFIX must equal src/pulls/pr-hold-state.ts's");
  assert.match(step.run ?? "", /gh pr view "\$PULL_REQUEST" .*--json [^\n]*labels/, "the labels come from the pull request as it is now");
  assert.ok(!(step.run ?? "").includes("${{"), "`${{ }}` inside run: is pasted into the shell as text; route it through env:");
});
