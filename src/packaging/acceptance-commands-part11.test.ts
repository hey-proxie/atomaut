/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 11) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classifyCommand, acceptanceReport,
} from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  runsTheWholeSuite, suiteTestFiles, suiteScriptsFor,
} from "../acceptance-commands/suite-and-checkout-commands.ts";

import {
  FIXTURE_PROJECT, LAUNCH_DIRECTORY, fixtureProjectFiles, refusedFixture, trackInGit,
  writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("DIRECTION 2 -- `npm run test:org` and `npm run test:all` are RECOGNISED and charged their own "
  + "population, rather than executed having been charged nothing", () => {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  for (const command of ["npm run test:org", "npm run test:all"]) {
    assert.equal(runsTheWholeSuite(command), true,
      `${command} runs every org test file; reading it as "names no test file" is how it reached the `
      + "runner in a job with no token and no corpus");
    const verdict = classifyCommand(command, { capabilities: caps });
    assert.equal(verdict.verdict, "refused",
      `${command} must be refused, not handed to the runner -- that is the 2026-09-09 failure: a red `
      + "check naming an author for a line they never wrote");
    assert.match(verdict.reason!, /\.test\.ts/, "the refusal must NAME a file, or it is not followable");
  }
  // CONTROL: the capabilities decide it, never the command's shape.
  assert.equal(classifyCommand("npm run test:all",
    { capabilities: { history: true, token: true, fleet: true, corpus: true } }).verdict, "runnable");
});

/**
 * #2207 -- A CHAIN RUNS EVERY SCRIPT IT NAMES, SO IT IS CHARGED EVERY SCRIPT IT NAMES.
 *
 * `suiteScriptsFor` returned the FIRST match from one non-global `exec`, while the pattern's own
 * `(?:^|&&|\|\||;)` alternation exists precisely to recognise a whole-suite call inside a chain. So
 * `npm run test:ts && npm run test:org` -- a command that grammar accepts -- was charged `test:ts`'s
 * population while the shell ran both, and the org half's token requirement was never read: `runnable` in
 * a job with no token, which is the 2026-09-09 failure this whole mechanism exists to prevent, reached
 * from the direction #2153 left open.
 *
 * THE CONTROL IS THE FIRST SCRIPT ON ITS OWN. Under these same capabilities `npm run test:ts` is
 * runnable, so the refusal below is the SECOND script being read rather than a chain being refused for
 * its shape -- an assertion met by refusing every chain would pin nothing.
 */
test("a CHAINED whole-suite command is charged the UNION of every script it names, not the first", () => {
  const caps = { history: true, token: false, fleet: false, corpus: true };
  const chain = "npm run test:ts && npm run test:org";
  assert.deepEqual(suiteScriptsFor(chain), ["test:ts", "test:org"],
    "both halves run, so both must be named -- resolving only the first is how the org half's "
    + "requirements went unread");
  const verdict = classifyCommand(chain, { capabilities: caps });
  assert.equal(verdict.verdict, "refused",
    "the chain runs `test:org` in a job with no token; reading it as runnable hands the runner a command "
    + "that goes red naming an author for a line they never wrote");
  const named = verdict.reason!.match(/[\w.-]+\.test\.ts/)?.[0];
  assert.ok(named, `the refusal must NAME a file, or it is not followable: ${verdict.reason}`);
  const ts = suiteTestFiles("test:ts");
  const org = suiteTestFiles("test:org");
  assert.ok(org.some((f: string) => f.endsWith(named!)) && !ts.some((f: string) => f.endsWith(named!)),
    `${named} must come from the SECOND script's population -- a refusal sourced from \`test:ts\` alone `
    + "would pass this test while the union was still never taken");
  assert.equal(classifyCommand("npm run test:ts", { capabilities: caps }).verdict, "runnable",
    "CONTROL: the first script alone is runnable under these same capabilities, so the refusal above is "
    + "the second script being charged rather than a chain refused for its shape");
  assert.equal(classifyCommand("npm run test:org && npm run test:ts", { capabilities: caps }).verdict,
    "refused", "order must not decide it: the union is the same set either way round");
  assert.deepEqual(suiteScriptsFor("npm test && npm test"), ["test"],
    "one population named twice is required once -- charging it twice would double every walk this gate "
    + "does for no new fact");
});

test("an unrecognised script name THROWS rather than reading as a population of none", () => {
  assert.throws(() => suiteTestFiles("test:no-such-script"), /names no .* glob/,
    "returning `[]` here is exactly the hole this function exists to close: an empty population makes "
    + "the union of requirements empty, so the command passes the capability gate having examined "
    + "nothing -- and `unmetCommandRequirements` returning `[]` is indistinguishable from `this command "
    + "needs nothing`");
});

/**
 * REFUSED IS NOT GREEN FOR A WHOLE-SUITE COMMAND (ceo, 2026-09-09). "An acceptance job that passes
 * having verified nothing is how `verified` comes to mean `unexamined`."
 *
 * Every OTHER refusal stays `ok: true`, and the distinction is not a nicety: those are a legitimate "not
 * this job's to run" — the author NAMED a file, and this job cannot run that particular one. `npm test`
 * names nothing, so refusing it means the PR has declared no acceptance this job can act on at all.
 */
test("a whole-suite acceptance line FAILS the job, and the message names the fix rather than the state", () => {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const report = acceptanceReport("Acceptance: npm test", () => 0, { capabilities: caps });
  assert.equal(report.ok, false, "passing here is how `verified` comes to mean `unexamined`");
  assert.match(report.lines[0], /Name the files this change is verified by/);
  assert.match(report.lines[0], /no token and no corpus/,
    "the refusal must say WHY this job cannot, or the author reads it as the tool being broken");
});

test("CONTROL: a refusal of a NAMED file stays a pass -- the author did their part and this job cannot "
  + "run that one file. Failing both would make the two indistinguishable, and they need opposite fixes", () => {
  // #790/#878: this USED TO name a real production test file (first `queue-table.test.ts`, then
  // `row-claim-live.test.ts`) as its "a file this job refuses" fixture -- and it broke exactly the way
  // ceo named: a `// no-token:` declaration landing on that real file (for an unrelated PR) made this
  // control pass or fail on whether somebody edited it, which is #777's own fixture-fragility shape one
  // layer over. A SYNTHETIC fixture this test creates and destroys itself cannot break under a future
  // declaration on anybody else's file, ever.
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const dir = mkdtempSync(join(tmpdir(), "acceptance-control-"));
  try {
    const fixture = join(dir, "needs-token.test.ts");
    writeFileSync(fixture, "// requires: token\n");
    const named = acceptanceReport(
      `Acceptance:\nnpx tsx --test ${fixture}\nnode -e "process.exit(0)"\n`, () => 0, { capabilities: caps });
    assert.equal(named.ok, true);
    assert.match(named.lines[0], /REFUSED/);
    assert.doesNotMatch(named.lines[0], /Name the files/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EXECUTED NOTHING FAILS: every command refused and none run is the absence of an answer, not a pass", () => {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const fixture = refusedFixture();
  try {
  const report = acceptanceReport(`Acceptance: npx tsx --test ${fixture.path}`, () => 0, { capabilities: caps });
  assert.equal(report.ok, false);
  assert.ok(report.lines.some((line) => line.startsWith("ACCEPTANCE: EXECUTED NOTHING")),
    "the verdict must be its own line, not a modifier on the refusal -- a reader scanning for a failure "
    + "reads line starts");
  assert.match(report.lines.join("\n"), /no token, no fleet and no corpus/,
    "and it must say what this job cannot do, or the author reads it as the tool being broken");
  } finally {
    fixture.cleanup();
  }
});

test("A REFUSED LINE PASSES ONLY BESIDE A RAN LINE -- refusing one named file while another actually "
  + "runs is a partial answer; refusing every one is no answer at all", () => {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const fixture = refusedFixture();
  try {
    const mixed = acceptanceReport(
      `Acceptance:\nnpx tsx --test ${fixture.path}\n`
      + 'node -e "process.exit(0)"\n', () => 0, { capabilities: caps });
    assert.ok(mixed.lines.some((line) => /REFUSED/.test(line)), "the positive control: one line really was refused");
    assert.equal(mixed.ok, true, "one command ran, so the section examined something");
    assert.ok(!mixed.lines.some((line) => line.startsWith("ACCEPTANCE: EXECUTED NOTHING")));
  } finally {
    fixture.cleanup();
  }
});

test("CONTROL: a section with commands that all RUN is untouched, and an empty section is not this "
  + "verdict -- MISSING and NONE are their own answers and must not be renamed", () => {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const ran = acceptanceReport('Acceptance: node -e "process.exit(0)"', () => 0, { capabilities: caps });
  assert.equal(ran.ok, true);
  assert.ok(!ran.lines.some((line) => /EXECUTED NOTHING/.test(line)));

  assert.deepEqual(acceptanceReport("no sections here", () => 0, { capabilities: caps }).lines,
    ["ACCEPTANCE: MISSING"], "MISSING is not EXECUTED NOTHING: one is a body with no declaration, the "
    + "other a declaration this job cannot act on");
});
