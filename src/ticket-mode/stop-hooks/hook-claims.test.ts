// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text; nothing is spawned
import { test } from "node:test";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { stopVerdict } from "../hook.ts";
import { CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE } from "../plan-claims/path-claims.ts";
import type { PlanningRunOptions, RetriedClaims } from "./hook-claims.types.ts";
import { FINDINGS_GIVEN_FILE, ORDER_FILE, QUESTION_FILE } from "../worker-files/worker-files.ts";
import type { HeldClaim } from "../plan-claims/path-claims.types.ts";
import { isOutcomeWritten } from "../pool-settle/pool-outcome.ts";
import assert from "node:assert/strict";

const PLANNED = { kind: "planned" };
const SHELL_RUN: HeldClaim = { key: "A11-196", state: "running", paths: ["atomaut:ui/src/shell/App.tsx", "atomaut:ui/test/fixtures.ts"] };
const planWith = (...paths: string[]): string => `# Plan\n\n## Approach\n\nDo it.\n\n## Paths\n\n${paths.map((path) => `- \`${path}\``).join("\n")}\n`;

function assertNeverRetriedPlan(paths: string[]): void {
  const { directory } = planningRun({ "A11-200": { "plan.md": planWith(...paths) } });
  assert.equal(stopVerdict(directory).code, 0, paths.join(", "));
  assert.equal(existsSync(join(directory, CLAIMS_RETRIED_FILE)), false, "no mark when nothing was claimed");
}

/**
 * A planning run's ticket directory: its outcome, the paths other tickets held when its brief was written, the list of its tickets with their plan folders (the one the findings check reads too), and each
 * ticket's plan files (`plans[key]`, file name to text). `order` is the batch's `order.json`, when it has one.
 * @param plans each ticket's plan files, by ticket key, as file name to text
 * @param options what the run holds, where it differs from the default
 * @param options.claims the paths other tickets held when the brief was written
 * @param options.withoutClaims whether the run has no list of them at all
 * @param options.order the batch's order.json, when it has one
 */
function planningRun(plans: Record<string, Record<string, string>>, { claims = [SHELL_RUN], withoutClaims = false, order }: PlanningRunOptions = {}) {
  const directory = temporaryDirectory("ticket-hook-claims-");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify(PLANNED));
  if (!withoutClaims) writeFileSync(join(directory, CLAIMS_GIVEN_FILE), JSON.stringify(claims));
  const rows = Object.keys(plans).map((key) => ({ key, planDir: join(directory, "plan", key), urls: [] }));
  writeFileSync(join(directory, FINDINGS_GIVEN_FILE), JSON.stringify(rows));
  const planFiles = rows.map(({ key, planDir }) => ({ planDir, files: Object.entries(plans[key]) }));
  for (const { planDir, files } of planFiles) {
    mkdirSync(planDir, { recursive: true });
    for (const [name, text] of files) writeFileSync(join(planDir, name), text);
  }
  if (order !== undefined) writeFileSync(join(directory, "plan", ORDER_FILE), JSON.stringify(order));
  return { directory, planDir: (key: string) => join(directory, "plan", key) };
}

/**
 * The planner writing its outcome again after a retry, as the refusal tells it to: a file newer than the stale mark the retry left.
 * @param directory the ticket's folder whose outcome is written again
 */
function writeOutcomeAgain(directory: string): void {
  const later = Date.now() / 1000 + 5;
  writeFileSync(join(directory, "outcome.json"), JSON.stringify(PLANNED));
  utimesSync(join(directory, "outcome.json"), later, later);
}

test("A11-212: a planned stop whose plan claims a folder another ticket writes in is refused once, naming the folder and the narrower paths, and the outcome is stale until it is written again", () => {
  const { directory, planDir } = planningRun({ "A11-200": { "plan.md": planWith("atomaut:ui/test/", "atomaut:ui/src/pages/settings/") } });
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2);
  const said = refused.say.join("\n");
  for (const part of ["A11-200 (plan in ", planDir("A11-200"), "`atomaut:ui/test/` is a folder A11-196 (`ui/test/fixtures.ts`) also writes into", "a folder of its own such as `ui/test/<feature>/`", "the one automatic retry", `write ${join(directory, "outcome.json")} again as the last thing you do`]) {
    assert.ok(said.includes(part), `the refusal says ${part}`);
  }
  assert.equal(said.includes("ui/src/pages/settings"), false, "it names only the folder that is shared");
  const retried = JSON.parse(readFileSync(join(directory, CLAIMS_RETRIED_FILE), "utf8")) as RetriedClaims;
  assert.deepEqual(retried.folders, ["atomaut:ui/test/"]);
  assert.equal(existsSync(join(directory, "stop-refusals")), false, "the retry does not use the outcome refusal count");
  assert.equal(isOutcomeWritten(directory), false, "the refused outcome is stale, so the board does not settle the plan while the planner narrows it");
  writeFileSync(join(planDir("A11-200"), "plan.md"), planWith("atomaut:ui/test/settings/", "atomaut:ui/src/pages/settings/"));
  writeOutcomeAgain(directory);
  assert.equal(isOutcomeWritten(directory), true, "the outcome the planner writes again is the board's to read");
  assert.equal(stopVerdict(directory).code, 0, "a plan that now claims its own folders is allowed");
});

test("A11-212: a plan that claims the folder again is allowed through the second time, for the board to send to a person: the mark is all that bounds the retry", () => {
  const { directory } = planningRun({ "A11-200": { "plan.md": planWith("atomaut:ui/test/") } });
  assert.equal(stopVerdict(directory).code, 2, "the first claim is asked about");
  writeOutcomeAgain(directory);
  assert.deepEqual(Array.from({ length: 3 }, () => stopVerdict(directory).code), [0, 0, 0]);
});

test("A11-212: a folder in a step section is read like one in the Paths section", () => {
  const plan = `# Plan\n\n### Step 1 of 2: shell\n\n- \`atomaut:ui/test/\`\n\n## Paths\n\n- \`atomaut:src/a.ts\`\n`;
  const { directory } = planningRun({ "A11-200": { "plan.md": plan } });
  assert.equal(stopVerdict(directory).code, 2);
});

test("A11-212: a plan of files, of folders nobody else writes in, or of a file another ticket claims too is never retried", () => {
  for (const paths of [["atomaut:ui/test/fixtures.ts", "atomaut:ui/src/shell/App.tsx"], ["atomaut:ui/test/settings/", "atomaut:docs/"], ["atomaut:.acceptance/", "atomaut:.changeset/"]]) assertNeverRetriedPlan(paths);
});

test("A11-212: only a planned outcome with a list is retried: a needs-human outcome, a run with no list or an unreadable one, and a plan folder with a question or no plan are not", () => {
  const broad = { "A11-200": { "plan.md": planWith("atomaut:ui/test/") } };
  const asked = planningRun(broad);
  writeFileSync(join(asked.directory, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "which?", escalation: "reserved" }));
  assert.equal(stopVerdict(asked.directory).code, 0, "a needs-human outcome");
  assert.equal(stopVerdict(planningRun(broad, { withoutClaims: true }).directory).code, 0, "a run with no list (a worker's run, or a board older than this)");
  const unreadable = planningRun(broad);
  writeFileSync(join(unreadable.directory, CLAIMS_GIVEN_FILE), "{}");
  const said = stopVerdict(unreadable.directory);
  assert.equal(said.code, 0);
  assert.match(said.say.join("\n"), /is not a list of held paths, so the plan was not checked and the stop is ALLOWED/);
  assert.equal(stopVerdict(planningRun({ "A11-200": { [QUESTION_FILE]: "**Escalation:** reserved\n\nwhich?" } }).directory).code, 0, "a ticket that wrote a question");
  const empty = planningRun({ "A11-200": {} });
  assert.equal(stopVerdict(empty.directory).code, 0, "a plan folder with no plan is the board's refusal");
});

test("A11-212: a plan folder that cannot be read is allowed out loud, for the board's check to decide", () => {
  const { directory, planDir } = planningRun({ "A11-200": { "plan.md": planWith("atomaut:ui/test/") } });
  const said = stopVerdict(directory, { read: (path) => { if (path.startsWith(planDir("A11-200"))) throw new Error("EIO"); return readFileSync(path, "utf8"); } });
  assert.equal(said.code, 0);
  assert.match(said.say.join("\n"), /could not check the plan against .*\(EIO\), so the stop is ALLOWED/);
});

test("A11-212: the tickets of a batch are checked against each other, unless the batch's order sequences them", () => {
  const plans = { "A11-200": { "plan.md": planWith("atomaut:ui/test/") }, "A11-201": { "plan.md": planWith("atomaut:ui/test/fixtures.ts", "atomaut:ui/src/pages/tickets/") } };
  const together = planningRun(plans, { claims: [] });
  const refused = stopVerdict(together.directory);
  assert.equal(refused.code, 2, "A11-200's folder holds A11-201's file");
  assert.match(refused.say.join("\n"), /A11-200 \(plan in .*\): `atomaut:ui\/test\/` is a folder A11-201 \(`ui\/test\/fixtures\.ts`\) also writes into/);
  assert.equal(refused.say.join("\n").includes("A11-201 (plan in"), false, "A11-201 claims a file: it is not asked to narrow");
  const unrelated = planningRun({ ...plans, "A11-201": { "plan.md": planWith("atomaut:ui/src/pages/tickets/") } }, { claims: [] });
  assert.equal(stopVerdict(unrelated.directory).code, 0, "per-feature paths run side by side");
  const ordered = planningRun(plans, { claims: [], order: { "A11-200": { repo: "agent-org", after: [] }, "A11-201": { repo: "agent-org", after: ["A11-200"] } } });
  assert.equal(stopVerdict(ordered.directory).code, 0, "a ticket after another is not run beside it");
  const refusedOrder = planningRun(plans, { claims: [], order: { "A11-200": { repo: "agent-org", after: ["A11-200"] } } });
  assert.equal(stopVerdict(refusedOrder.directory).code, 2, "an order the board would refuse sequences nothing");
});

test("A11-212: a plan that misses a blocker's findings and claims a folder is asked about the findings first, and about the folder at the next stop", () => {
  const { directory, planDir } = planningRun({ "A11-200": { "plan.md": planWith("atomaut:ui/test/") } });
  const url = "https://github.com/a11ign/agent-org/pull/1841";
  writeFileSync(join(directory, FINDINGS_GIVEN_FILE), JSON.stringify([{ key: "A11-200", planDir: planDir("A11-200"), urls: [url] }]));
  const first = stopVerdict(directory);
  assert.equal(first.code, 2);
  assert.ok(first.say.join("\n").includes(url), "the findings first");
  assert.equal(existsSync(join(directory, CLAIMS_RETRIED_FILE)), false);
  writeFileSync(join(planDir("A11-200"), "plan.md"), `# Plan\n\n## What the blockers found\n\n- ${url}: no effect.\n\n## Paths\n\n- \`atomaut:ui/test/\`\n`);
  writeOutcomeAgain(directory);
  const second = stopVerdict(directory);
  assert.equal(second.code, 2);
  assert.ok(second.say.join("\n").includes("`atomaut:ui/test/` is a folder A11-196"), "then the folder");
});

test("HEY-319: a plan that claims another ticket's own folder is told once, naming the folder and its ticket, and then allowed", () => {
  const { directory } = planningRun({ "A11-902": { "plan.md": planWith("atomaut:results/dev-loop/a11-865/", "atomaut:results/dev-loop/a11-902/") } }, { claims: [] });
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2);
  const said = refused.say.join("\n");
  assert.ok(said.includes("`atomaut:results/dev-loop/a11-865/` is A11-865's own folder, so this claim holds nothing."), said);
  assert.equal(said.includes("a11-902/`"), false, "its own folder is not named");
  assert.equal(said.includes("goes to a person"), false, "the claim is dropped, not refused");
  writeOutcomeAgain(directory);
  assert.equal(stopVerdict(directory).code, 0, "the same retry's mark ends it");
});

test("A11-212: a run whose list of plan folders is missing is allowed out loud, for the board's check to decide", () => {
  const { directory } = planningRun({ "A11-200": { "plan.md": planWith("atomaut:ui/test/") } });
  rmSync(join(directory, FINDINGS_GIVEN_FILE));
  const said = stopVerdict(directory);
  assert.equal(said.code, 0);
  assert.match(said.say.join("\n"), /is missing or is not a list, so the plan was not checked and the stop is ALLOWED/);
});
