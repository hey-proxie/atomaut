/**
 * NOTHING HAS EVER RUN A ROW'S ACCEPTANCE COMMAND -- pipeline unit 2, #353. Every PR body carries an
 * `Acceptance:` line; the only thing that has ever executed it is the author, reporting in prose.
 *
 * Three outcomes, and the tests below exist because they must never collapse into two: RAN (the command
 * actually executed, exit code is the verdict), REFUSED (needs the fleet/lab/runs/, named, never gates),
 * MISSING (no acceptance line at all -- must FAIL, never read as a pass).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

import { classifyCommand } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { extractAcceptanceSection } from "../acceptance-commands/suite-and-checkout-commands.ts";
import {
  FIXTURE_PROJECT, LAUNCH_DIRECTORY, SKIP_FIXTURE, fixtureProjectFiles, trackInGit, writeProject,
} from "./acceptance-commands.test.support-1.ts";

// --- the fixture project (#3233) ---

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());
trackInGit(FIXTURE_PROJECT);
process.chdir(FIXTURE_PROJECT);
after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

// --- classifyCommand ---

test("classifyCommand: an ordinary test/build command is runnable", () => {
  assert.deepEqual(classifyCommand("npx tsx --test packages/lab/src/packaging/foo.test.ts"),
    { verdict: "runnable" });
});

test("classifyCommand: THE #353 RESOURCE BAN -- every fleet/lab pattern is refused, named", { skip: SKIP_FIXTURE }, () => {
  const cases = [
    "npm run fleet:deploy",
    "npm run lab:job -- -e job=capture",
    "npm run training:capture",
    "npm run worker:deploy",
    "npm run evidence:check -- http://worker",
    "npm run gate:stability",
    "npm run capture:check -- --worker=http://x",
  ];
  for (const command of cases) {
    const result = classifyCommand(command);
    assert.equal(result.verdict, "refused", `expected ${command} to be refused`);
    assert.ok((/** @type {{reason:string}} */(result)).reason.length > 0, `${command} must name a reason`);
  }
});

test("classifyCommand: THE #353 CORPUS BAN -- every runs/-reading gate is refused, named", () => {
  const cases = [
    "npm run rules:gate",
    "npm run rules:coverage",
    "npm run training:check-signals",
    "npm run corpus:starvation",
    "npm run scorer:shortcuts",
  ];
  for (const command of cases) {
    const result = classifyCommand(command);
    assert.equal(result.verdict, "refused", `expected ${command} to be refused`);
  }
});

test("classifyCommand: #2473 the check-signals GATE stays refused in every spelling that runs it", () => {
  // The positive control for the runnable case below: the anchored pattern must still bite the gate.
  for (const command of [
    "npm run check-signals",
    "npm run check-signals -- --require-complete",
    "npm run training:check-signals:complete",
    "node packages/lab/src/training/check-signals.mjs",
    "node packages/lab/src/training/check-signals.mjs --require-complete",
  ]) {
    assert.equal(classifyCommand(command).verdict, "refused", `expected ${command} to be refused`);
  }
});

test("classifyCommand: #2473 a test FILE whose name merely begins `check-signals-` is runnable -- `-` is a "
  + "word boundary, so the bare word refused it as \"reads runs/\" though its closure never reaches runs/", () => {
  for (const command of [
    "npx tsx --test packages/lab/src/training/check-signals-pipe.test.ts",
    "npx tsx --test packages/lab/src/training/check-signals.test.ts",
  ]) {
    assert.deepEqual(classifyCommand(command), { verdict: "runnable" }, `expected ${command} to be runnable`);
  }
});

test("classifyCommand: a command that merely MENTIONS a banned word without the pattern is still runnable", () => {
  // `worker-fleet` contains "worker" but not the `worker:` script-name shape this bans.
  assert.deepEqual(classifyCommand("npx tsx --test packages/worker-fleet/src/cli-flags.test.ts"),
    { verdict: "runnable" });
});

test("classifyCommand: #1860 a genuine corpus-backup invocation is still refused, named", { skip: SKIP_FIXTURE }, () => {
  for (const command of [
    "node packages/lab/scripts/corpus-backup.mjs",
    "npm run corpus:backup",
    "A11Y_CORPUS_REMOTE=/mnt/pve/backup/a11y npm run corpus:backup",
  ]) {
    const result = classifyCommand(command);
    assert.equal(result.verdict, "refused", `expected ${command} to be refused`);
    assert.match((/** @type {{reason:string}} */(result)).reason, /corpus backup/);
  }
});

test("classifyCommand: #1860 a test file merely NAMED after corpus-backup is still runnable -- the exact "
  + "false positive that refused #1860's own acceptance command on `corpus-backup.test.ts`", () => {
  assert.deepEqual(
    classifyCommand("npx rstest run --config scripts/rstest/rstest.config.ts "
      + "--include packages/lab/src/packaging/corpus-backup.test.ts"),
    { verdict: "runnable" });
});

// --- extractAcceptanceSection ---

test("extractAcceptanceSection: no Acceptance: line anywhere is MISSING", () => {
  assert.deepEqual(extractAcceptanceSection("Just a PR body with no acceptance section."), { kind: "missing" });
});

test("extractAcceptanceSection: undefined/null body is MISSING, never a crash", () => {
  assert.deepEqual(extractAcceptanceSection(undefined), { kind: "missing" });
  assert.deepEqual(extractAcceptanceSection(null), { kind: "missing" });
});

test("extractAcceptanceSection: THE #353 PROOF SHAPE -- an inline command on the header's own line", () => {
  assert.deepEqual(extractAcceptanceSection('Acceptance: node -e "process.exit(1)"'),
    { kind: "commands", commands: ['node -e "process.exit(1)"'] });
});

test("extractAcceptanceSection: a bare header followed by one command on the next line", () => {
  const body = "## What\n\nSome prose.\n\nAcceptance:\nnpx tsx --test packages/lab/src/packaging/foo.test.ts\n\nMutation:\nnpm run mutate -- --file=x\n";
  assert.deepEqual(extractAcceptanceSection(body),
    { kind: "commands", commands: ["npx tsx --test packages/lab/src/packaging/foo.test.ts"] });
});

test("extractAcceptanceSection: multiple commands, one per line, stop at the blank line", () => {
  const body = "Acceptance:\nnpx tsx --test a.test.ts\nnpx tsx --test b.test.ts\n\nMore prose after a blank line.";
  assert.deepEqual(extractAcceptanceSection(body),
    { kind: "commands", commands: ["npx tsx --test a.test.ts", "npx tsx --test b.test.ts"] });
});

test("extractAcceptanceSection: stops at a Mutation: header even with no blank line between", () => {
  const body = "Acceptance:\nnpx tsx --test a.test.ts\nMutation:\nnpm run mutate -- --file=x";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("extractAcceptanceSection: stops at a markdown heading", () => {
  const body = "Acceptance:\nnpx tsx --test a.test.ts\n## Next section\nmore text";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("extractAcceptanceSection: fenced code delimiters are stripped, not treated as commands", () => {
  const body = "Acceptance:\n```shell\nnpx tsx --test a.test.ts\n```\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("extractAcceptanceSection: comment lines INSIDE A FENCE are skipped, not run as commands", () => {
  // Unfenced, a `#`-line reads as a markdown heading and ends the section (see the heading test above);
  // fenced, it is a shell comment annotating the block -- the real shape #331's own issue body used.
  const body = "Acceptance:\n```shell\n# 1. explain what this does\nnpx tsx --test a.test.ts\n# 2. a second note\n```\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("extractAcceptanceSection: ACCEPTANCE (follow-up) -- an unfilled HTML-comment template is MISSING, "
  + "never a command", () => {
  // GitHub's own PR-template convention (`<!-- one command per line -->`) is exactly what a real,
  // well-meaning template guidance under this header looks like -- and it must never reach `execSync`.
  const body = "Acceptance:\n<!-- one command per line -->";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "missing" });
});

test("extractAcceptanceSection: MUTATION TARGET -- an HTML comment is stripped even OUTSIDE a fence, "
  + "unlike `#` which reads as a heading there", () => {
  const body = "Acceptance:\n<!-- one command per line -->\nnpx tsx --test a.test.ts";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("extractAcceptanceSection: a MULTI-LINE HTML comment is stripped in full, not just its first line", () => {
  const body = "Acceptance:\n<!--\n  one command per line\n  see CONTRIBUTING.md\n-->\nnpx tsx --test a.test.ts";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test('extractAcceptanceSection: "Acceptance: none — <reason>" is a deliberate, honest opt-out', () => {
  assert.deepEqual(extractAcceptanceSection("Acceptance: none — this PR only reorders comments, nothing to run"),
    { kind: "none", reason: "this PR only reorders comments, nothing to run" });
});

test('extractAcceptanceSection: "none" with a plain hyphen is accepted the same way', () => {
  assert.deepEqual(extractAcceptanceSection("Acceptance: none - docs only"), { kind: "none", reason: "docs only" });
});

test("extractAcceptanceSection: MUTATION TARGET -- \"none\" with NO reason is MISSING, not a free pass", () => {
  assert.deepEqual(extractAcceptanceSection("Acceptance: none"), { kind: "missing" });
  assert.deepEqual(extractAcceptanceSection("Acceptance: none —"), { kind: "missing" });
});

// --- acceptanceReport: the composed verdict ---

// --- testFileArgumentsResolve: the fifth hazard, found on #350 ---

// --- #419: four forms authors keep writing, each measured against the real parser and hit by a real PR ---

// Form 1: a markdown heading is the header too.

// Form 2: a backticked command is still the command.

// #658: a closing backtick is an end-of-command marker even when it is not the last character on the
// line, and a bare command's trailing em-dash commentary must never reach argv.

// Form 3: a `\` line continuation is one command, not two.

// --- #2068: an UNCLOSED QUOTE is a continuation too -- the same fact as `\` in another spelling ---
//
// The incident: #1989's Acceptance was a four-line `node --input-type=module -e '…'` that runs correctly
// in any shell. On the runner (PR #2064, run 35832677295) it reached `/bin/bash -c` as four fragments --
// `unexpected EOF while looking for matching '`, then three lines reported as "not a command" -- so
// `acceptance` was red and `gate` red behind it on a row whose command was right. Reflowed onto one line
// with identical semantics it passed. Nothing anywhere said the shape was forbidden.
//
// The population these tests have to separate: a line that ends MID-STRING (join it) from a line that
// merely CONTAINS a quote character (leave it alone). The second is the dangerous half -- joining a
// balanced line swallows the command after it, and a bare apostrophe in a comment is the shape that
// tempts a regex into exactly that.

// --- #2178: a TRAILING OPERATOR is the third continuation -- `&&`, `||`, `|` and `|&` never end a command ---
//
// The incident shape: `npm run build &&` on one line and `npm test` on the next reached bash as two commands.
// The first is `syntax error: unexpected end of file`; the second runs ALONE and can be green, so the
// conjunction the author wrote (the second only if the first) asserted nothing. The first fragment also
// classified `runnable`, so nothing warned at filing time.

// Form 4: a trailing `# comment` on a `tsx --test` line is not a file argument.

// --- #419 FOLLOW-UP, form 5: a blank line after the HEADER is not the terminator, only one after a
// command is. Markdown convention puts a blank line after every heading, so `## Acceptance` -- the form
// #419 itself just made acceptable -- combined with that convention landed straight back on MISSING,
// found live on PR #413. This form is MORE likely after #419's own fix, not less. ---

// --- #510: a test file declares `// requires: <capability>`; a command naming it is REFUSED, named, in
// a job that does not have that capability -- rather than reporting a green RAN that only happened to be
// true because the test's own `t.skip()` fallback quietly passed. #497 adds the one axis a PR body can
// change: `History: full` deepens the checkout that declaration asks for. ---

// --- #497: `History: full` in a PR body ---

// --- #510/#497 integration through `acceptanceReport`, which is what `main()` actually calls ---

// --- #540: a second Acceptance:/Refutation: header is DUPLICATE, never silently the first ---

// --- #621: a test file's requirements are DERIVED from its import closure, not read off an opt-in
// header. board-document-chrome-resolver.test.ts has no `// requires:` header at all and reaches `gh`
// only transitively, through `resolveChromeBinary()` in packages/agent-org/src/board-document.ts -- the fourth instance
// in two days of exactly this shape (#382), and the whole reason #510's header alone could never catch
// it: an opt-in declaration cannot catch the file whose author did not know there was something to
// declare. (Original worked example, board-style.test.ts via `collect()`, retired 2026-09-10 -- #906.) ---

// --- a11ign/a11ign#3103: a project test reaches the tool as `atomaut/src/<module>.mjs`, a bare specifier the relative walk cannot see, so
// a test whose only route to a reader was through the tool was derived as needing NOTHING. The fixture is built by the test: a reader module under
// an installed `node_modules/atomaut`, and the same reader beside the test for the relative control. ---

// --- #731: `runsRoot` (the corpus-location resolver) means TWO things -- reading evidence, and choosing a
// writable location -- and the closure walk above could only ask one question of a call to it. #718
// (git-fixture-cache.mjs, a real file that called it to pick a cache location it creates itself) was the
// motivating case and was REVERTED as the incident's stopgap while this fix landed -- so it is gone from
// `main`, and a test naming it as its subject would pass or fail on whether somebody reverted that file,
// which is exactly what happened here. THE CLASSIFIER'S BEHAVIOUR IS THE SUBJECT; a file that happens to
// exercise it is not -- so every fixture below is built by the test, not borrowed from the tree, except
// `corpus-settled.mjs` (kept deliberately: a REAL file whose corpus dependency is real, the boundary that
// stops this fix becoming "never refuse").
//
// NEITHER THIS SECTION NOR ITS FIXTURES SPELL THE RESOLVER'S NAME FOLLOWED BY `(` CONTIGUOUSLY -- this file
// is itself walked by the #621 self-reference test below, and a call-shaped mention in a test NAME or a
// fixture STRING LITERAL is real code, not a comment; `stripComments` cannot fix that half. Every mention
// here either drops the trailing parenthesis (harmless in prose) or is built the same concatenated way
// `fingerprint()` builds its own patterns in acceptance-commands.ts. ---

// --- #827: `token` means TWO things too -- a file whose OWN operation needs it, and a file that merely
// SHARES A MODULE with one that does. `board-markdown.test.ts`/`board-achievement-retirement.test.ts` each
// import only `document` from `board-document.ts`, render it from a literal fixture, and pass with `gh`
// stubbed to exit 4 -- but the walk scans the WHOLE FILE's text for every pattern, not the one export a
// caller actually imports, so reaching `board-document.ts` at all charges every test for its OTHER
// export (`todaysReleaseExists`, a real `gh release view` spawn) even when that export is never imported.
//
// SAME SELF-REFERENCE DISCIPLINE AS THE #731 SECTION ABOVE: this file is walked by its own #621
// self-reference test (`REAL_FILE`, above), so nothing here spells `execFileSync("gh"` contiguously --
// every fixture builds it through `spell()`, exactly as the corpus section builds `runsRoot(`. ---

// #827's own two REAL fixtures, board-markdown.test.ts and board-achievement-retirement.test.ts, retired
// 2026-09-10 in guard triage 4 of 6 (#906). No other surviving packaging test imports only a SAFE export
// of a module that also spawns `gh` elsewhere, so the acceptance test that named them directly (asserting
// their `// no-token:` declaration was honoured) is removed rather than re-pointed at a fixture that would
// not reproduce the same shape. The mechanism itself is unaffected and still proven by the REGRESSION and
// MUTATION tests above, against `writeSyntheticMixedModule` -- this test was the additional, real-world
// confirmation, and its premise (these two specific files existing) is now false.

// --- #513's OTHER HALF: the command everybody actually types ---
//
// `unmetCommandRequirements` and `unmetCommandClosureRequirements` both opened with
// `if (!/tsx --test/.test(command)) return []`, so the capability gate asked whether a command NAMED a
// file needing a capability. `npm test` names none and runs them all.
//
// Measured 2026-09-09: four PRs red on `acceptance / run` at once, every one for `gh: To use GitHub CLI
// in a GitHub Actions workflow, set the GH_TOKEN environment variable`, in a job that passes no token BY
// DESIGN because it runs commands taken from a stranger's PR body. None of the four had touched the code
// that failed; the check named their authors for a line they never wrote.
//
// #513 split `row-claim-live.test.ts` out precisely so a `tsx --test` command naming it could be refused.
// That half worked. This is the half nobody had.

// --- A SECTION THAT EXECUTED NOTHING IS NOT A SECTION THAT PASSED ---
//
// `evidence:check`'s examined-nothing shape, in the acceptance job. MEASURED 2026-09-09: 55 of the 145
// PRs merged that day had an acceptance job that executed no command and concluded success. Almost every
// one was `tsx --test packages/lab/src/packaging/<x>.test.ts` refused for `token` -- the tracker and
// pipeline tooling, which is exactly the code the rest of the org now relies on.
//
// Three of the 55 were found by the PM re-running the declared commands at the merge commit by hand. The
// shape is generic to the closure walk, not to those three, which is why this is a rule rather than
// three fixes.

// --- #1035: `History: full` IS A DECLARATION, NOT A COMMAND, WHEREVER IT SITS ---
//
// Found 2026-09-12 while opening #1034. The line is documented as position-independent -- "a bare line,
// deliberately … needs no section parser" -- and `hasFullHistoryDeclaration` reads it from the WHOLE body.
// But `commandLinesAfter` took it as a command AND, being followed by a blank line, terminated on the next
// one, so the fenced block below it was never reached:
//
//     INSIDE  the section:  commands = ["History: full"]     <- the prose line, and nothing else
//     OUTSIDE the section:  commands = ["npx tsx --test …"]
//
// The tool then printed "every command above was refused" (true, of a command nobody wrote as one) and
// "`History: full` is declared, but no named test file declares `// requires: history`" (the named file
// declares it on line 13). One placement, two messages, neither naming it -- and it cost three checks of
// things that were already right before I read the parser instead of the message.

// #1116: THE REFUSAL NAMED THE FAULT AND NEVER THE REMEDY.
//
// `// no-token:` appeared in this file's messages exactly once — in the branch that fires when you get it
// WRONG. So an author learned the mechanism existed only by misusing it. Measured on #1009: the author
// spent the fix moving assertions between files, and the declaration that would have answered it was four
// hundred lines from the message that refused them.
//
// A GUARD MESSAGE MUST BE FOLLOWABLE. This one said what was wrong without saying what to do.

// --- #728: what this cannot parse, it must not make claims about
//
// Measured on #727. The acceptance command was
// `node packages/guards/src/tree-wide-guards.mjs | xargs npx tsx --test`, and the runner reported
// `fail (matched no file: node, |, xargs)` -- a claim about the filesystem, and a false one. `|` is not
// a filename at all, and a reader following that message goes looking for missing test files.
//
// #419 closed the BACKTICK form and the pipe form was never considered; #727 is the first acceptance
// command in the repository to contain a pipe. The REFUSAL is correct -- a guard that cannot verify a
// line must not pass it. What was wrong is what it said.

// --- #1140: a declaration naming a COMMAND is judged by whether the entry spawns it by string ---

// --- #1449: the token CHARGE recognises `execFile`, and the spawns it reads are one list ---

// --- #1458: the spawn is located by SHAPE, so an edit above it moves the expectation with it ---

// --- #1465: a `// no-token:` line is read, or refused -- never silently ignored ---

// --- #1636: the closure charge follows what the importer's code REACHES, not every name a module imports ---

// --- #2099: `token` IS THE FOURTH CAPABILITY AND A ROW CAN NOW DECLARE IT ---
//
// `jobCapabilities()` names four capabilities the acceptance job can lack. A row could declare three:
// `history` in the body, `fleet` by the template's required dropdown, `corpus` by the template's prose
// rule. `token` had nothing, so a `gh` Acceptance was either RUN WITHOUT A CREDENTIAL (the bare spelling,
// classified `runnable`, dying on `set the GH_TOKEN environment variable`) or NEVER RUN AT ALL (the `$ `
// spelling, classified prose), and nothing said so until `pr-open` -- after a builder had claimed the row
// and built the change.
//
// The tests below pin BOTH DIRECTIONS of each half: the declared spelling and the undeclared one.

// The `row-file` WIRING -- that `fileRefusalReason` actually calls this rule -- is pinned in
// `row-file.test.ts` instead, and the reason is this file's own subject: importing `row-file.ts` here
// puts a `gh` spawn in THIS file's import closure, which charges it `token` and makes the Acceptance
// command that runs it unrunnable in the acceptance job. Measured: it did, and took four other tests red
// with it. `row-file.test.ts` carries the `// no-token: gh` declaration that answers it, proved rather
// than asserted, and is where every other `fileRefusalReason` verdict already lives.

// #3233: the test that read the row template's `Hand-run:` wording (`.github/ISSUE_TEMPLATE/backlog-row.yml`) is not here any more -- that
// file is a11ign's, so whether it names the field is a11ign's to assert, not this tool's.

// --- #2118: THE OTHER HALF OF #2099 -- the declaration was required, the OUTPUT was not ---
//
// #2105 gave `token` what `fleet` has: a declared field, then verified. Only the declaration half bit.
// `handRunAcceptanceReason` refused to FILE a `gh` Acceptance with no `Hand-run:` line, and after that
// NOTHING required the pasted output to exist at all: a body could declare `Hand-run:`, paste nothing,
// and merge green. Measured on the shipped module at `e1b8b7bc5`, 2026-09-23 -- `acceptanceReport` of a
// declared-hand-run body with no output anywhere returned `{ ok: true }`.
//
// THE ASYMMETRY IS WHY IT MATTERED. `Acceptance: none -- <reason>` claims nothing was run.
// `Hand-run:` asserts a human DID run something -- a positive claim about work performed, and the only
// one on this path that nothing checked.
//
// THE RULING, in the tests as well as in the code: shape 1 of the two #2118 offered -- a named
// `## Hand-run output` section that is not empty. Shape 2 (the output matched against the declared
// command string) is refused because the only half of it checkable here is the COMMAND STRING, and that
// proxy fails in both directions; `handRunEvidence`'s own comment carries the full argument. So these
// tests pin what this check DOES prove -- that a human wrote something there -- and, just as explicitly,
// that its message says what it did not.

// --- #2118: `handRunEvidence` itself -- what counts as pasted, and what only looks like it ---
//
// THE POSITIVE CONTROL FOR EVERY `null` BELOW IS THE LINE BESIDE IT: each empty reading is followed by the
// same body with real text in the same place, returning it. An emptiness assertion whose control the
// writer cannot point at is this repo's own recorded defect, and these are deliberately paired rather than
// grouped so the pointing is local.

// --- #2221: THE CAPABILITY GATE IS KEYED ON THE FILES A COMMAND NAMES, NOT ON THE RUNNER'S NAME. Both
// requirement checks opened with "is this `tsx --test` or a whole suite", so `rstest run --include <file>`
// -- the spelling every row is now required to write -- was charged nothing: the same corpus-requiring
// file was refused via `npm test` and handed to the runner when named. ---

// #2192: A `## Region` COPY OF A WRONG ACCEPTANCE PATH VOUCHES FOR IT. Everything is injected -- `exists`,
// `regionEntries`, `trackedDirs`, `trackedFiles` -- so the rule is checked without the repository it runs in;
// the last test in the block reads the real tree, because the row's own defect was on a real path.

// ---- #3026: `cd <dir> && <runner> <file>` -- the directory is a `cd` argument, never a file to read

// ---- #3058: a leading `cd <dir> &&` is skipped by the first-token reading, so the TAIL is what is classified ---

// --- #1327: the corpus pattern named a CALL, and charged it wherever the call's text appeared -- including inside a string literal,
// where a sentence that merely MENTIONS `runsRoot()` is not a read of anything. Only the call-shaped pattern ignores string content: the
// two env-var spellings are real reads even when written as a string (`process.env["A11Y_RUNS_ROOT"]`), so their cases below stay charged.
// The fixtures build the resolver's call through `spell()`, for the same self-reference reason as the #731 section. ---

// --- #1340: with no TypeScript parser (a worktree with no `node_modules`) the scan falls back to the full text and charges the #1327 sentence
// again. The refusal that came from the fallback must say so, and a refusal that did not must not. `createClosureMemo({ parser })` is the seam. ---

