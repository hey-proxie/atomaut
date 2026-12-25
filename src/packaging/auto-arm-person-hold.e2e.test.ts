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
import { skipUnlessProgram } from "../lib/needs-program.ts";
import { AT_2328, HEAD, HOLD_CASES, type HoldCase } from "../holds/person-hold.fixtures.ts";
import { armStep } from "./auto-arm-person-hold.test.support.ts";

const NEEDS_JQ = skipUnlessProgram("jq", "auto-arm.yml's arming step runs it");

const EXECUTABLE = 0o755;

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

/** The timeline read's answer for `pull`. */
function timelineOf(pull: Held): unknown {
  return { data: { repository: { pullRequest: { headRefOid: pull.head ?? HEAD, timelineItems: { nodes: pull.events } } } } };
}

/** What the stub `gh` answers for `pull`. */
function answers(pull: Held | null): Record<string, string> {
  const head = pull?.head ?? HEAD;
  const pr = { state: "OPEN", baseRefName: "main", isCrossRepository: false, reviewDecision: "APPROVED", isDraft: pull?.isDraft === true, labels: [], headRefOid: head };
  const timeline = pull === null ? "" : JSON.stringify(timelineOf(pull));
  return { PR_JSON: JSON.stringify(pr), TIMELINE: timeline };
}

test("HEY-305: an approved draft a person made is not marked ready or armed, and the line names them", { skip: NEEDS_JQ }, () => {
  const out = runArmStep({ events: AT_2328, isDraft: true });
  assert.deepEqual([out.status, out.writes], [0, []], out.out);
  assert.match(out.out, /leaving #2603 .* untouched -- held by DanBeckDev/);
});

/** The `jq` program the arming step names the holder with, read from its text. */
function holderProgram(): string {
  const found = /holder=\$\(jq -r --arg accounts "\$BOARD_ACCOUNTS" '([^']*)'/.exec(armStep().run ?? "");
  assert.ok(found, "the arming step still names the holder with jq");
  return found[1];
}

test("HEY-305: the job's rule answers every case as person-hold.ts does", { skip: NEEDS_JQ }, () => {
  // `jq` takes all the timelines at once, so the step's own program answers the whole table in one start; a holder it names nothing for reads `nobody`.
  const program = `.[] | ((${holderProgram()}) // "nobody")`;
  const asked = spawnSync("jq", ["-r", "--arg", "accounts", armStep().env?.BOARD_ACCOUNTS ?? "", program], { encoding: "utf8", input: JSON.stringify(HOLD_CASES.map((each) => timelineOf(each))) });
  assert.equal(asked.status, 0, asked.stderr);
  const expected = HOLD_CASES.map((each) => `${each.name}: ${each.by?.replace("the code host", "GitHub") ?? "nobody"}`);
  assert.deepEqual(asked.stdout.trimEnd().split("\n").map((holder, at) => `${HOLD_CASES[at]?.name}: ${holder}`), expected);
  const free = runArmStep(HOLD_CASES.find((each) => each.by === null) ?? null);
  assert.deepEqual([free.status, free.writes.length], [0, 1], `a pull request nobody holds is armed:\n${free.out}`);
});

test("HEY-305: a timeline that cannot be read arms nothing and fails the job", { skip: NEEDS_JQ }, () => {
  const out = runArmStep(null);
  assert.deepEqual([out.status, out.writes], [1, []], out.out);
});
