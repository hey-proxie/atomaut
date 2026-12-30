/**
 * The report outcomes when nothing executed, and when a refused command sits beside one that ran.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { acceptanceReport } from "../../acceptance-commands/acceptance-report-and-closure/body-sections-report.ts";
import { ASKS_HISTORY, REAL_FILE, startFixtureProject } from "./acceptance-commands-fixture.ts";
import type { RefusedFixture } from "./executed-nothing.types.ts";

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

/**
 * A SYNTHETIC file this job refuses, for the tests below: a real file could stop asking for history, and the tests would then pass with nothing refused.
 */
function refusedFixture(): RefusedFixture {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-refused-"));
  const path = join(directory, "asks-history.test.ts");
  writeFileSync(path, ASKS_HISTORY);
  return { path, cleanup: () => rmSync(directory, { recursive: true, force: true }) };
}

function assertExecutedNothingFails(path: string): void {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const report = acceptanceReport(`Acceptance: npx tsx --test ${path}`, () => 0, { capabilities: caps });
  assert.equal(report.ok, false);
  assert.ok(report.lines.some((line) => line.startsWith("ACCEPTANCE: EXECUTED NOTHING")),
    "the verdict must be its own line, not a modifier on the refusal -- a reader scanning for a failure "
    + "reads line starts");
  assert.match(report.lines.join("\n"), /no token, no fleet and no corpus/,
    "and it must say what this job cannot do, or the author reads it as the tool being broken");
}

function assertRefusedLinePassesBesideRanLine(path: string): void {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const mixed = acceptanceReport(
    `Acceptance:\nnpx tsx --test ${path}\n`
    + 'node -e "process.exit(0)"\n', () => 0, { capabilities: caps });
  assert.ok(mixed.lines.some((line) => /REFUSED/.test(line)), "the positive control: one line really was refused");
  assert.equal(mixed.ok, true, "one command ran, so the section examined something");
  assert.ok(mixed.lines.every((line) => !line.startsWith("ACCEPTANCE: EXECUTED NOTHING")));
}

function assertRefutationRefusalDoesNotFail(path: string): void {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const report = acceptanceReport(
    'Acceptance:\nnode -e "process.exit(0)"\n'
    + `Refutation:\nnpx tsx --test ${path}\n`, () => 0,
    { capabilities: caps });
  assert.ok(report.lines.some((line) => /REFUSED/.test(line)), "the positive control: the Refutation line really was refused");
  assert.equal(report.ok, true);
  assert.ok(report.lines.every((line) => !/EXECUTED NOTHING/.test(line)));
}

test("EXECUTED NOTHING FAILS: every command refused and none run is the absence of an answer, not a pass", () => {
  const fixture = refusedFixture();
  try {
    assertExecutedNothingFails(fixture.path);
  } finally {
    fixture.cleanup();
  }
});

test("A REFUSED LINE PASSES ONLY BESIDE A RAN LINE -- refusing one named file while another actually "
  + "runs is a partial answer; refusing every one is no answer at all", () => {
  const fixture = refusedFixture();
  try {
    assertRefusedLinePassesBesideRanLine(fixture.path);
  } finally {
    fixture.cleanup();
  }
});

test("CONTROL: a section with commands that all RUN is untouched, and an empty section is not this "
  + "verdict -- MISSING and NONE are their own answers and must not be renamed", () => {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const ran = acceptanceReport('Acceptance: node -e "process.exit(0)"', () => 0, { capabilities: caps });
  assert.equal(ran.ok, true);
  assert.ok(ran.lines.every((line) => !/EXECUTED NOTHING/.test(line)));

  assert.deepEqual(acceptanceReport("no sections here", () => 0, { capabilities: caps }).lines,
    ["ACCEPTANCE: MISSING"], "MISSING is not EXECUTED NOTHING: one is a body with no declaration, the "
    + "other a declaration this job cannot act on");
});

test("THE BOUNDARY: a REFUTATION section that executed nothing does NOT fail -- the tree tells authors "
  + "to declare a command it refuses by design there, and refusing their body for obeying it is worse", () => {
  const fixture = refusedFixture();
  try {
    assertRefutationRefusalDoesNotFail(fixture.path);
  } finally {
    fixture.cleanup();
  }
});

const NO_LOGIN = { history: true, token: false, fleet: false, corpus: false };

/**
 * The report's first line for one Acceptance command that ends with the given exit code.
 * @param command the command under `Acceptance:`
 * @param code the exit code it ends with
 * @param capabilities what the job can do, with no login by default
 */
const lineFor = (command: string, code: number, capabilities = NO_LOGIN) => acceptanceReport(`Acceptance: ${command}`, () => code, { capabilities }).lines[0];

test("a FAILED test in a job with no login says so beside the failure, and a pass, a job with a login and a command that runs no test do not", () => {
  const command = `npx tsx --test ${REAL_FILE}`;
  assert.match(lineFor(command, 1), /-> fail \(exit 1\)\. If the output above says `gh` needs a login: this job has none/);
  assert.match(lineFor(command, 0), /-> pass \(exit 0\)$/);
  assert.match(lineFor(command, 1, { ...NO_LOGIN, token: true }), /-> fail \(exit 1\)$/);
  assert.match(lineFor('node -e "process.exit(1)"', 1), /-> fail \(exit 1\)$/);
});
