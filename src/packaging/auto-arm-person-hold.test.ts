// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * HEY-305: THE ARM JOB MUST NOT ARM A PULL REQUEST A PERSON HOLDS. A dispatch can wait minutes for a runner (23:29:50 to 23:32:51 on #2603) and act on a pull request a person has drafted meanwhile, before the board's `hold:board`
 * label is on it. The job checks out no code, so the rule of `src/holds/person-hold.ts` is written in its `jq`: this file runs the step's own `run:` text, with `gh` replaced by a stub, against the same table of cases.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { skipUnlessProgram } from "../lib/needs-program.ts";
import { AT_2328, BOARD, HEAD, HOLD_CASES, type HoldCase } from "../holds/person-hold.fixtures.ts";

const NEEDS_JQ = skipUnlessProgram("jq", "auto-arm.yml's arming step runs it");
const WORKFLOW = fileURLToPath(new URL("../../.github/workflows/auto-arm.yml", import.meta.url));
const EXECUTABLE = 0o755;

type Step = { env?: Record<string, string>; run?: string };
type Held = { events: HoldCase["events"]; head?: string; isDraft?: boolean };
type Ran = { status: number | null; out: string; writes: string[] };

/** The stub `gh`: an approved pull request, the timeline in `$TIMELINE` (or a refusal when it is empty), no stack; anything else is a write and is recorded. */
const GH_STUB = `#!/bin/sh
case "$1 $2" in
  "pr view") printf '%s\\n' "$PR_JSON"; exit 0;;
  "api graphql") [ -n "$TIMELINE" ] || exit 1; printf '%s\\n' "$TIMELINE"; exit 0;;
  "api -H") exit 0;;
esac
printf '%s\\n' "$*" >> "$GH_RECORD"
`;

/** The job arms the pull request of `each` case exactly when nobody holds it, and names who does. */
function assertAnswers(each: HoldCase): void {
  const out = runArmStep(each);
  assert.equal(out.status, 0, `${each.name}:\n${out.out}`);
  assert.equal(out.writes.length, each.by === null ? 1 : 0, `${each.name}:\n${out.out}`);
  if (each.by !== null) assert.ok(out.out.includes(`held by ${each.by.replace("the code host", "GitHub")}`), `${each.name}:\n${out.out}`);
}

/** Run the arming step for an approved pull request whose timeline is `events` at `head`; a null `pull` is a timeline read that fails. */
function runArmStep(pull: Held | null): Ran {
  const dir = mkdtempSync(join(tmpdir(), "auto-arm-person-"));
  try {
    return runIn(dir, pull);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** {@link runArmStep} of `pull`, with its stubs and record in `dir`. */
function runIn(dir: string, pull: Held | null): Ran {
  const record = join(dir, "gh-calls");
  layStubs(dir);
  const step = armStep();
  const env = {
    PATH: `${dir}:${process.env.PATH}`,
    ...Object.fromEntries(Object.entries(step.env ?? {}).filter(([, value]) => !String(value).includes("${{"))),
    ...answers(pull), GH_TOKEN: "minted", PULL_REQUEST: "2603", REPOSITORY: "hey-proxie/atomaut", GH_RECORD: record,
  };
  const result = spawnSync("bash", ["-e", "-c", step.run ?? ""], { cwd: dir, encoding: "utf8", env });
  const writes = existsSync(record) ? readFileSync(record, "utf8").split("\n").filter(Boolean) : [];
  return { status: result.status, out: result.stdout + result.stderr, writes };
}

/** Put the stub `gh`, and a `sleep` that does not, in `dir`. */
function layStubs(dir: string): void {
  writeFileSync(join(dir, "gh"), GH_STUB);
  writeFileSync(join(dir, "sleep"), "#!/bin/sh\nexit 0\n");
  for (const program of ["gh", "sleep"]) chmodSync(join(dir, program), EXECUTABLE);
}

/** What the stub `gh` answers for `pull`. */
function answers(pull: Held | null): Record<string, string> {
  const head = pull?.head ?? HEAD;
  const pr = { state: "OPEN", baseRefName: "main", isCrossRepository: false, reviewDecision: "APPROVED", isDraft: pull?.isDraft === true, labels: [], headRefOid: head };
  const timeline = pull === null ? "" : JSON.stringify({ data: { repository: { pullRequest: { headRefOid: head, timelineItems: { nodes: pull.events } } } } });
  return { PR_JSON: JSON.stringify(pr), TIMELINE: timeline };
}

function armStep(): Step {
  const doc = parseYaml(readFileSync(WORKFLOW, "utf8")) as { jobs: Record<string, { steps: Step[] }> };
  const step = (doc.jobs["arm-approved"]?.steps ?? []).find((each) => (each.run ?? "").includes("--auto"));
  assert.ok(step, "arm-approved must still have the step that arms");
  return step;
}

test("HEY-305: an approved draft a person made is not marked ready or armed, and the line names them", { skip: NEEDS_JQ }, () => {
  const out = runArmStep({ events: AT_2328, isDraft: true });
  assert.deepEqual([out.status, out.writes], [0, []], out.out);
  assert.match(out.out, /leaving #2603 .* untouched -- held by DanBeckDev/);
});

test("HEY-305: the job's rule answers every case as person-hold.ts does", { skip: NEEDS_JQ }, () => {
  for (const each of HOLD_CASES) assertAnswers(each);
});

test("HEY-305: a timeline that cannot be read arms nothing and fails the job", { skip: NEEDS_JQ }, () => {
  const out = runArmStep(null);
  assert.deepEqual([out.status, out.writes], [1, []], out.out);
});

test("HEY-305: the job's board accounts are the board's four Apps", () => {
  assert.deepEqual(armStep().env?.BOARD_ACCOUNTS?.split(" "), BOARD);
});
