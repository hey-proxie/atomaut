/**
 * THE PR TEMPLATE MUST NOT MAKE A PR PASS THE ACCEPTANCE GATE BY DEFAULT.
 *
 * `ci.yml`'s `acceptance` job runs the commands in a PR's `Acceptance:` block and FAILS a PR that has
 * none (#353). The template exists so authors know the field is there at all — the enforcement shipped
 * first, and five open PRs failed a gate for a field nobody had been told about.
 *
 * The hazard the template introduces is the opposite one: a template that ships a placeholder command,
 * or whose guidance parses AS a command, would make every unfilled PR pass having checked nothing. That
 * is this repository's most-recorded defect arriving through the affordance rather than through the gate.
 *
 * Both halves are pinned here, against the REAL parser rather than a copy of its rules.
 */
import { declareWalkScope } from "../../lib/walk-scope.ts";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { acceptanceReport } from "../../acceptance-commands/acceptance-report-and-closure/body-sections-report.ts";
import { extractAcceptanceSection } from "../../acceptance-commands/suite-and-checkout-commands/pr-body-section-reading.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";

/**
 * This guard reads only `scripts`, `.github/PULL_REQUEST_TEMPLATE.md` and `.agent-org`, so a diff that cannot reach them need not run this file.
 * Undeclared means unbounded, which would run all 173 always-run guards on every pull request.
 * `declareWalkScope` fails this file if it reads outside the scope, so a scope that is too narrow is loud.
 * `.agent-org` is there because the imported `project-vocabulary.ts` reads `.agent-org/project.json` at import time.
 */
export const WALK_SCOPE = ["scripts",".github/PULL_REQUEST_TEMPLATE.md", ".agent-org"];
await declareWalkScope(import.meta.url);

const TEMPLATE = join(HOME_CHECKOUT, ".github/PULL_REQUEST_TEMPLATE.md");
const body = () => readFileSync(TEMPLATE, "utf8");

test("the UNFILLED template fails the acceptance gate — it must never pass by default", () => {
  const report = acceptanceReport(body(), () => 0);
  assert.equal(report.ok, false,
    "an author who opens a PR without filling in `Acceptance:` must be told so by the gate. A template "
    + "that passes unfilled certifies every PR having run nothing.");
  assert.deepEqual(report.lines, ["ACCEPTANCE: MISSING"]);
});

test("the template ships NO runnable command — not even a harmless-looking one", () => {
  const section = extractAcceptanceSection(body());
  assert.equal(section.kind, "missing",
    "a placeholder command in the template would run on every PR that left it in place, and would pass. "
    + "`npm run lint` as a default is exactly the kind of harmless-looking line that produces a green "
    + "check nobody chose.");
});

test("guidance sits ABOVE the header, because an HTML comment after it parses as a COMMAND", () => {
  const lines = body().split("\n");
  const header = lines.findIndex((line) => /^\s*Acceptance:/.test(line));
  if (header === -1) {
    assert.ok(lines.some((line) => line.startsWith("Acceptance file:") && line.includes(".acceptance/")),
      "the template must carry an `Acceptance:` header, or the `Acceptance file:` pointer to `.acceptance/` (ADR 0044).");
    return;
  }
  const next = lines[header + 1] ?? "";
  assert.ok(next.trim() === "" || /^(?:\*\*|__)?Mutation:/i.test(next.trim()),
    "the line after `Acceptance:` must be blank (or `Mutation:`). Anything else — an HTML comment most "
    + `likely — is read as a command to run. Found: ${JSON.stringify(next)}`);
});

test("the guidance names the three refusal classes, so an author is not surprised by a REFUSED verdict", () => {
  const text = body();
  for (const needle of ["fleet:", "runs/", "none —"]) {
    assert.ok(text.includes(needle),
      `the template must mention \`${needle}\` so the author knows why a command would be refused rather `
      + "than run, and what the deliberate opt-out looks like.");
  }
});
