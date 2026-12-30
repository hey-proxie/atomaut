/**
 * #3209: `pr:open` AND `pr:edit` RUN EVERY REPORT CI'S ACCEPTANCE JOB RUNS, because both iterate one exported list.
 *
 * `checkBody` composed two reports (Acceptance, Closes) while the CI entry composed four (plus `Mutation:` and
 * `## Measured`), so a body passed `pr:open` and went red in CI: 8 of the 9 acceptance failures sampled on #928 were
 * `MUTATION: MISSING`. That is paperwork, knowable before the pull request exists.
 *
 * THE ROW'S ITEM 2 SAYS "a count claim outside a `## Measured` block is REFUSED", AND CI DOES NOT DO THAT.
 * `measuredSectionReport` is scoped to a DECLARED section on purpose (its own header: "a machine cannot find the
 * numbers in prose"), so a claim in no block reads `MEASURED: NOT DECLARED` and passes. What CI refuses is a
 * `## Measured` section that holds no command with its output, and that is what is pinned below: the same line, from
 * `checkBody`. Refusing prose claims would be a new CI rule and not a shift-left of an existing one.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { CI_BODY_REPORTS, runCiBodyReports } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { measuredSectionReport, mutationRecordReport } from "../../acceptance-commands/acceptance-report-and-closure/mutation-measured-and-first-flow-records.ts";
import { planInvocation } from "../../bin/bin-program.ts";
import { COMMANDS, FIXED_ARGS } from "../../commands.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { REPO } from "../../project/project-identity.ts";
import { checkBody, EXIT_NOTHING_SENT, main } from "../../pulls/pr-open.ts";
import type { MainRun, ReportScene } from "./pr-open-runs-every-ci-body-report.types.ts";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

const ACCEPTANCE = 'Acceptance: node -e "process.exit(0)"';
const CLOSES = "Closes: none — a reason";
const withTest = { ok: true as const, files: ["src/packaging/example.test.ts"] };
const noTests = { ok: true as const, files: ["src/example.mjs"] };
const body = (...extra: string[]) => [ACCEPTANCE, CLOSES, ...extra].join("\n\n");
/** The acceptance text is the added file's, since the body is no longer an acceptance source. */
const ACCEPTANCE_FILE = ".acceptance/agent~example-1.md";
const viaFile = (text: string, diff: typeof withTest) =>
  ({ run: () => 0, diff: { ...diff, files: [...diff.files, ACCEPTANCE_FILE], added: [ACCEPTANCE_FILE] }, readFile: () => text });
const check = (text: string, diff: typeof withTest) => checkBody(text, viaFile(text, diff));

test("#3209 (1), as amended by a11ign/a11ign#3282: a body with no `Mutation:` record over a diff that changes a test prints CI's own line and OPENS", () => {
  const diff = withTest;
  const printed = check(body(), diff);
  const ciLine = mutationRecordReport({ body: body(), diff }).line;
  assert.equal(printed.ok, true, "a missing record is paperwork, and CI no longer fails a pull request for it");
  assert.match(ciLine, /^MUTATION: MISSING \(printed, not failing\)/, "the line under comparison is the printed omission, not an empty match");
  assert.ok(printed.lines.includes(ciLine), `checkBody prints the line the CI entry prints:\n${printed.lines.join("\n")}`);

  const accepted = check(body("Mutation: none -- the example only renames a fixture"), diff);
  assert.equal(accepted.ok, true);
  assert.ok(accepted.lines.some((line) => line.startsWith("MUTATION: NONE")));

  const twice = check(body("Mutation: a", "Mutation: b"), diff);
  assert.equal(twice.ok, false, "POSITIVE CONTROL: the report can still say no -- a duplicated header is refused");
  assert.ok(twice.lines.some((line) => line.startsWith("MUTATION: DUPLICATE")));
});

test("#3209 (1): a diff with no test file owes no record, so the ordinary case still opens", () => {
  const result = check(body(), noTests);
  assert.equal(result.ok, true);
  assert.ok(result.lines.some((line) => line.startsWith("MUTATION: NOT REQUIRED")));
});

test("#3209 (1): a diff that could not be read is UNCHECKED and not a refusal, as in CI", () => {
  const unreadable = { ok: false as const, why: "git said: boom" };
  const result = checkBody(body(), { run: () => 0, diff: unreadable });
  assert.ok(result.lines.some((line) => line.startsWith("MUTATION: UNCHECKED")));
  assert.ok(result.lines.some((line) => line.startsWith("ACCEPTANCE: MISSING")), "the refusal is the acceptance's");
  assert.equal(mutationRecordReport({ body: body(), diff: unreadable }).ok, true, "and the mutation report is not what refused");
  const exempt = runCiBodyReports({ body: body(), run: () => 0, diff: unreadable, author: "dependabot[bot]" });
  assert.equal(exempt.ok, true, exempt.lines.join("\n"));
  assert.ok(exempt.lines.some((line) => line.startsWith("MUTATION: UNCHECKED")));
  const none = checkBody(body(), { run: () => 0 });
  assert.ok(none.lines.some((line) => line.startsWith("MUTATION: UNCHECKED")), "a caller handing no diff is told so");
});

test("#3209 (2): a `## Measured` section with no command and its output is REFUSED with CI's own line", () => {
  const claim = "## Measured\n\n25 of 57 runs failed on acceptance.";
  const refused = check(body(claim), noTests);
  const ciLine = measuredSectionReport(body(claim)).line;
  assert.equal(refused.ok, false);
  assert.match(ciLine, /^MEASURED: MALFORMED/);
  assert.ok(refused.lines.includes(ciLine), `checkBody prints the line the CI entry prints:\n${refused.lines.join("\n")}`);

  const recorded = "## Measured\n\n```\n$ node -e \"console.log(25)\"\n25\n```";
  const accepted = check(body(recorded), noTests);
  assert.equal(accepted.ok, true, "POSITIVE CONTROL: the same claim with a command and its output passes");
  assert.ok(accepted.lines.includes("MEASURED: RECORDED"));
});

test("#3209 (3): the CLI entry and `checkBody` run ONE exported list, and it holds six reports today", () => {
  assert.equal(CI_BODY_REPORTS.length, 6, "POSITIVE CONTROL for the emptiness: a refactor that empties the list fails here");
  assert.deepEqual(CI_BODY_REPORTS.map((entry) => entry.name), ["acceptance", "closes", "class", "mutation", "measured", "first-flow"]);
});

function addSeventhReport() {
  const added = { name: "seventh", report: () => ({ ok: false, lines: ["SEVENTH: REFUSED -- added to the one list"] }) };
  CI_BODY_REPORTS.push(added);
  return added;
}

function withReportRemovedAfter(added: (typeof CI_BODY_REPORTS)[number], scene: ReportScene): void {
  try {
    scene();
  } finally {
    CI_BODY_REPORTS.splice(CI_BODY_REPORTS.indexOf(added), 1);
  }
}

function assertSeventhReportRuns(): void {
  const text = body();
  const result = check(text, noTests);
  assert.equal(result.ok, false);
  assert.ok(result.lines.includes("SEVENTH: REFUSED -- added to the one list"));
  assert.deepEqual(runCiBodyReports({ body: text, ...viaFile(text, noTests) }), result,
    "the function the CLI entry calls gives the same answer as the one `pr:open` calls");
}

test("#3209 (3): a report added to the list is run by `checkBody` with no second edit", () => {
  const added = addSeventhReport();
  withReportRemovedAfter(added, assertSeventhReportRuns);
  assert.equal(CI_BODY_REPORTS.length, 6, "the list is restored, so no other test sees the seventh");
});

test("#3209 (3): neither `checkBody` nor the CLI entry spells its own list of reports", async () => {
  const { readFileSync } = await import("node:fs");
  const strip = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8")
    .split("\n").filter((line) => !/^\s*(?:\/\/|\*|\/\*\*)/.test(line)).join("\n");
  const prOpen = ["../../pulls/pr-open.ts", "../../pulls/pr-open/checks-before-send.ts"].map(strip).join("\n");
  const reports = ["acceptanceReport", "closesDeclarationReport", "mutationRecordReport", "measuredSectionReport", "defectClassReport"];
  for (const name of reports) {
    assert.ok(!prOpen.includes(`${name}(`), `pr-open calls ${name} itself, a second spelling of the list`);
  }
  const acceptance = strip("../../specs/acceptance-commands.ts");
  const main = acceptance.slice(acceptance.indexOf("\nexport function main() {"));
  for (const name of reports) {
    assert.ok(!main.includes(`${name}(`), `acceptance-commands.ts's main() calls ${name} itself, a second spelling`);
  }
  assert.ok(main.includes("runCiBodyReports("), "the positive control: main() does run the list");
});

function assertMainSendsExactlyWhenBodyPasses(mode: "edit" | "create", text: string, expected: number): void {
  const { code, sent, error } = runMain([mode, ...(mode === "edit" ? ["7"] : ["--head", "agent/x"]), "--body", text], text);
  assert.equal(code, expected, `${mode}: ${error.join("")}`);
  assert.equal(sent.length > 0, expected === 0, `${mode}: sends exactly when the body passes`);
}

/** What the `git` stand-in answers `arguments_` when it is neither the diff nor the branch: the origin, or the commit. */
const originOrCommit = (arguments_: string[]) => (arguments_[0] === "remote" ? `https://github.com/${REPO}.git` : "deadbeef");

/** Runs `main` on `argv` over stand-ins that read `text` as the acceptance file, and returns its exit code with what it sent and printed. */
function runMain(argv: string[], text: string): MainRun {
  const sent: string[][] = [];
  const error: string[] = [];
  const code = main({ argv, dependencies: {
    run: (arguments_) => { sent.push(arguments_); },
    git: (arguments_) => (arguments_[0] === "diff" ? (arguments_.includes("--diff-filter=A") ? [ACCEPTANCE_FILE] : [...withTest.files, ACCEPTANCE_FILE]).join("\0") : (arguments_.includes("--abbrev-ref") ? "agent/x" : originOrCommit(arguments_))),
    readFile: () => text,
    prHead: () => ({ ref: "agent/x", oid: "deadbeef" }),
    runAcceptance: () => 0,
    runMutation: () => 0,
    owner: () => null,
    out: () => {},
    err: (line) => { error.push(line); },
  } });
  return { code, sent, error };
}

test("#3209 (4): `pr:edit` is `pr-open.ts edit`, and `main` runs the same `checkBody` for it", () => {
  assert.equal(COMMANDS["pr:edit"], COMMANDS["pr:open"], "the same file");
  assert.deepEqual(FIXED_ARGS["pr:edit"], ["edit"]);
  assert.deepEqual(FIXED_ARGS["pr:open"], ["create"]);

  const malformed = body("## Measured\n\nA claim with no command.");
  for (const [mode, text, expected] of [["edit", malformed, EXIT_NOTHING_SENT], ["create", malformed, EXIT_NOTHING_SENT],
    ["edit", body("Mutation: none -- the example only renames a fixture"), 0], ["edit", body(), 0]] as const) assertMainSendsExactlyWhenBodyPasses(mode, text, expected);
});

test("HEY-455: the arguments planned for `pr:open edit` make `main` send one edit and no create", () => {
  const text = body();
  const plan = planInvocation(["pr:open", "edit", "7", "--body", text]);
  assert.ok("run" in plan);
  const { code, sent, error } = runMain(plan.run.args, text);
  assert.equal(code, 0, error.join(""));
  assert.deepEqual(sent.map((arguments_) => arguments_.slice(0, 3)), [["fake-pull-write", "edit", "7"]]);
});
