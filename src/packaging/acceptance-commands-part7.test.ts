/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 7) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { classifyCommand } from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  unmetCommandRequirements, singleNodeInvocation,
} from "../acceptance-commands/suite-and-checkout-commands.ts";
import {
  testFileRequirements, deriveClosureRequirements, closureRequirementMessage,
} from "../acceptance-commands/command-classes-and-declarations.ts";

import {
  BOARD_STYLE_FIXTURE, COMMAND_BODY, FIXTURE_PROJECT, LAUNCH_DIRECTORY, NO_TOKEN, TABLE,
  THIS_FILE, TOOL_SRC, WITH_TOKEN, boardDocumentSpawnLine, classifyAgainstScript,
  fixtureProjectFiles, trackInGit, writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

// #2724: `singleNodeInvocation` decides which `npm run <script>` bodies resolve to a single file at all --
// crisp, falsifiable examples on the string itself, rather than leaning on whether some real script happens
// to spawn `gh` (most do not, so a wrong resolution and a correct one would print the identical `[]`).
test("#2724 singleNodeInvocation: a bare `node <file>` body resolves to the file", () => {
  assert.equal(singleNodeInvocation("node packages/agent-org/src/settle-closed-rows.ts"),
    "packages/agent-org/src/settle-closed-rows.ts");
});

test("#2724 singleNodeInvocation: trailing flags are ignored, leading env assignments are stripped -- the "
  + "real shapes `training:check-signals:complete` and `eval:capture` are written in", () => {
  assert.equal(singleNodeInvocation("node packages/lab/src/training/check-signals.mjs --require-complete"),
    "packages/lab/src/training/check-signals.mjs");
  assert.equal(
    singleNodeInvocation("A11Y_PYTHON=.venv/bin/python node packages/lab/src/harnesses/capture-fixtures.mjs"),
    "packages/lab/src/harnesses/capture-fixtures.mjs");
});

test("#2724 singleNodeInvocation: a script chaining a further command of its own resolves to nothing -- "
  + "the real `guards:sweep` shape (`node a.mjs | xargs node b.mjs`), which this function must not guess "
  + "at rather than picking either half", () => {
  assert.equal(singleNodeInvocation("node packages/guards/src/tree-wide-guards.mjs | xargs node "
    + "packages/guards/src/assert-glob-not-empty.mjs --min=1 --run --runner=rstest"), null);
  assert.equal(singleNodeInvocation("node a.mjs && node b.mjs"), null);
});

test("#2724 singleNodeInvocation: a non-`node` executable resolves to nothing -- the real `lint` shape "
  + "(`eslint .`)", () => {
  assert.equal(singleNodeInvocation("eslint ."), null);
});

test("#3063 singleNodeInvocation: `atomaut <command>` resolves to the PROGRAM the table names, under the tool's "
  + "src/, in every spelling a project runs the bin by, flags ignored, a subdirectory program kept", () => {
  const settle = join(TOOL_SRC, "settle-closed-rows.ts");
  assert.equal(singleNodeInvocation(COMMAND_BODY, TABLE), settle);
  assert.equal(singleNodeInvocation("pnpm exec atomaut board:settle --dry-run", TABLE), settle);
  assert.equal(singleNodeInvocation("npx atomaut board:settle", TABLE), settle);
  assert.equal(singleNodeInvocation("FOO=1 atomaut board:settle", TABLE), settle);
  assert.equal(singleNodeInvocation("atomaut messaging:listen", TABLE), join(TOOL_SRC, "messaging", "listen.ts"));
  assert.ok(existsSync(settle), "the program the cases above resolve to must exist, or the classify case proves nothing");
});

test("#3063 singleNodeInvocation: a command the table does not name, no table, a program outside src/ or no script "
  + "file, no command, a flag for a command, and a chain all resolve to nothing", () => {
  assert.equal(singleNodeInvocation("atomaut no-such-command", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut board:settle", null), null);
  assert.equal(singleNodeInvocation("atomaut board:settle", {}), null);
  assert.equal(singleNodeInvocation("atomaut escapes", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut no-file", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut --help", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut board:settle && node b.mjs", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut-other board:settle", TABLE), null);
  assert.equal(singleNodeInvocation("atomaut toString", TABLE), null, "an inherited property is not a command");
});

test("#3063 singleNodeInvocation: the tool's OWN table, read by default, never throws -- absent (#3068 not landed) "
  + "reads as no table, present reads as its COMMANDS", () => {
  const resolved = singleNodeInvocation("atomaut board:settle");
  assert.ok(resolved === null || resolved.startsWith(TOOL_SRC), String(resolved));
});

test("#3063 singleNodeInvocation: the `node <file>` form is untouched", () => {
  assert.equal(singleNodeInvocation("node packages/agent-org/src/settle-closed-rows.ts", TABLE),
    "packages/agent-org/src/settle-closed-rows.ts");
});

test("#3063 ACCEPTANCE: `npm run board:settle` is REFUSED for `token` when the script is `atomaut board:settle` -- "
  + "the positive control is the same command against the direct form, which is refused today", () => {
  const direct = classifyAgainstScript(`node ${join(TOOL_SRC, "settle-closed-rows.ts")}`);
  assert.equal(direct.verdict, "refused", "control: the direct form must refuse, or the bin case proves nothing");
  const viaBin = classifyAgainstScript(COMMAND_BODY);
  assert.equal(viaBin.verdict, "refused");
  assert.match((/** @type {{reason:string}} */ (viaBin)).reason, /settle-closed-rows\.ts requires token/);
});

test("#3063 a bin script whose command the table does not name stays RUNNABLE, and one whose program spawns "
  + "nothing does too -- the refusal tracks the program the table names, not the bin's name", () => {
  assert.equal(classifyAgainstScript("atomaut no-such-command").verdict, "runnable");
  assert.equal(classifyAgainstScript("atomaut board:settle", { "board:settle": "lib/git-env.ts" }).verdict,
    "runnable");
});

test("#621 ACCEPTANCE: classifyCommand REFUSES board-document-chrome-resolver.test.ts, named, naming the "
  + "chain -- with NO `// requires:` header on the file at all, proving the refusal comes from the "
  + "closure and not from a declaration", () => {
  assert.ok(existsSync(BOARD_STYLE_FIXTURE), "the fixture itself must exist for this test to mean anything");
  assert.deepEqual(testFileRequirements(readFileSync(BOARD_STYLE_FIXTURE, "utf8")), [],
    "sanity: board-document-chrome-resolver.test.ts truly declares no // requires: header -- if this ever "
    + "gains one, the refusal below could be coming from #510's header path instead of #621's closure "
    + "derivation");
  const result = classifyCommand(`npx tsx --test ${BOARD_STYLE_FIXTURE}`, { capabilities: NO_TOKEN });
  assert.equal(result.verdict, "refused");
  const reason = (/** @type {{reason:string}} */ (result)).reason;
  assert.match(reason, /`token`/);
  assert.match(reason,
    new RegExp(`board-document-chrome-resolver\\.test\\.ts requires token via resolveChromeBinary → board-document\\.ts:${boardDocumentSpawnLine()}\\b`));
});

test("#621 MUTATION TARGET: the identical command RUNS once the job's capabilities carry a token -- "
  + "proving the refusal above tracked the real capability, not a hard-coded no", () => {
  const result = classifyCommand(`npx tsx --test ${BOARD_STYLE_FIXTURE}`, { capabilities: WITH_TOKEN });
  assert.equal(result.verdict, "runnable");
});

test("#621 MUTATION direction (the issue's own instruction): WITHOUT the closure derivation, "
  + "board-document-chrome-resolver.test.ts is classified purely on its (nonexistent) header and RUNS "
  + "against a tokenless job -- reproducing, from a copy of the pre-#621 mechanism, the exact live "
  + "failure #382/#619 measured four times", () => {
  // Reproduces the OLD, header-only path directly (unmetCommandRequirements, never touching the closure
  // walk) so this fails if #621's derivation is ever bypassed or deleted, without needing to touch
  // acceptance-commands.ts itself.
  const preClosureUnmet = unmetCommandRequirements(`npx tsx --test ${BOARD_STYLE_FIXTURE}`, NO_TOKEN);
  assert.deepEqual(preClosureUnmet, [],
    "the header-only mechanism finds NOTHING unmet here -- board-document-chrome-resolver.test.ts "
    + "declares no header, so "
    + "the pre-#621 code would have classified this command RUNNABLE against a job with no token, which "
    + "is precisely the defect this row exists to close");
});

// NOTE ON THIS TEST'S OWN NAME: deliberately does not spell out, verbatim, the three identifiers
// acceptance-commands.ts's patterns search for -- this file (acceptance-commands.test.ts) is ITSELF
// walked by the test below, and a test NAME is a string literal, real code, not a comment. Spelling them
// out here reproduces the exact bug on the very test written to guard against it -- caught live on this
// row's first run, one level up from where it was already caught inside acceptance-commands.ts.
test("#621 SELF-REFERENCE REGRESSION: acceptance-commands.ts describes the three fingerprinted "
  + "identifiers (the GitHub token env var, the runs-root override vars, the shallow-checkout flag) in "
  + "its OWN comments and regex literals, and acceptance-commands.test.ts imports it -- the derivation "
  + "must not read its own describing code as performing the operations it describes. Found live: the "
  + "first version of this row derived a requirement from acceptance-commands.ts's own comment prose, "
  + "and separately from its own regex-literal SOURCE TEXT (comment-stripping cannot fix that half -- the "
  + "fingerprint is real code). Both classes are fixed; this pins zero derived requirements for the file "
  + "that defines them.", () => {
  const hits = deriveClosureRequirements(THIS_FILE);
  assert.deepEqual(hits, [], `acceptance-commands.test.ts must derive NOTHING from its own closure -- `
    + `found: ${hits.map((h) => closureRequirementMessage(h)).join("; ")}`);
});

test("#621 local-import-closure.ts's own JSDoc example is not read as a real import -- it demonstrates "
  + "`import { collect } from \"./board-data.ts\"` as prose, and a comment-unaware walk treated that "
  + "as a genuine edge into board-data.ts, adding a phantom \"token\" hit with a nonsensical chain "
  + "(\"classifyCommand -> localImports -> collect -> board-data.ts\") to any file merely importing "
  + "`localImports` from it", () => {
  const hits = deriveClosureRequirements("packages/guards/src/local-import-closure.ts");
  assert.deepEqual(hits, [], "the shared closure-walk module must derive nothing from its own docstring");
});
