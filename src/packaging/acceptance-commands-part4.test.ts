/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 4) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import {
  classifyCommand, acceptanceReport,
} from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  extractAcceptanceSection, endsInsideQuote, endsInOperator,
} from "../acceptance-commands/suite-and-checkout-commands.ts";

import {
  FIXTURE_PROJECT, LAUNCH_DIRECTORY, fenced, fixtureProjectFiles, trackInGit, writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("#2068: the same shape in a BARE (unfenced) block joins, and still stops where the block ends", () => {
  const body = "Acceptance:\nnode -e 'const a = 1;\nconsole.log(a);'\n\nMutation: flip the joiner\n";
  assert.deepEqual(extractAcceptanceSection(body),
    { kind: "commands", commands: ["node -e 'const a = 1;\nconsole.log(a);'"] });
});

test("#2178: a fenced line ending in EACH of the four operators joins the next line -- one command, "
  + "never one per line, and never one operator standing in for the family", () => {
  for (const op of ["&&", "||", "|", "|&"]) {
    assert.deepEqual(extractAcceptanceSection(fenced(`npm run build ${op}`, "  npm test")),
      { kind: "commands", commands: [`npm run build ${op} npm test`] }, `operator ${op}`);
  }
});

test("#2178: a chain of several operator-ended lines is ONE command", () => {
  assert.deepEqual(extractAcceptanceSection(fenced("gh issue list |", "  jq length |", "  cat")),
    { kind: "commands", commands: ["gh issue list | jq length | cat"] });
});

test("#2178: what RUNS is the whole conjunction -- run() never sees the `&&` fragment", () => {
  const seen: string[] = [];
  const report = acceptanceReport(fenced("npm run lint &&", "  npm run typecheck"), (cmd) => { seen.push(cmd); return 0; },
    { commandExists: () => true });
  assert.equal(report.ok, true);
  assert.deepEqual(seen, ["npm run lint && npm run typecheck"]);
});

test("#2178 NEGATIVE CONTROLS: an operator that does not END the line, a lone `&` (background -- a complete "
  + "command), and an escaped `\\|` each leave the next line a SEPARATE command -- a joiner with no operator "
  + "test fuses every two-command Acceptance in the repository", () => {
  assert.deepEqual(extractAcceptanceSection(fenced("npm run a && npm run b", "npm run c")),
    { kind: "commands", commands: ["npm run a && npm run b", "npm run c"] });
  assert.deepEqual(extractAcceptanceSection(fenced("npm run a &", "npm run c")),
    { kind: "commands", commands: ["npm run a &", "npm run c"] });
  assert.deepEqual(extractAcceptanceSection(fenced("echo a\\|", "npm run c")),
    { kind: "commands", commands: ["echo a\\|", "npm run c"] });
});

test("#2178 THE RUNAWAY: an operator on the last line of the block stops at the CLOSING FENCE", () => {
  const body = `${fenced("npm run build &&")}\n## Mutation\n\nsomething else\n`;
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npm run build &&"] });
});

test("#2178: the same shape in a BARE (unfenced) block joins, and still stops where the block ends", () => {
  const body = "Acceptance:\nnpm run build &&\nnpm test\n\nMutation: flip the joiner\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npm run build && npm test"] });
});

test("#2178: #2068's two shapes still join beside the new one -- the positive control for the counts above", () => {
  assert.deepEqual(extractAcceptanceSection(fenced("node -e 'const a = 1;", "console.log(a);'")),
    { kind: "commands", commands: ["node -e 'const a = 1;\nconsole.log(a);'"] });
  assert.deepEqual(extractAcceptanceSection(fenced("node -e 1 \\", "  --check")),
    { kind: "commands", commands: ["node -e 1 --check"] });
});

test("#2178: the operator scanner itself", () => {
  const cases: Array<[string, boolean]> = [
    ["npm run build &&", true], ["npm run build &&  ", true], ["a ||", true], ["a |", true], ["a |&", true],
    ["a&&", true],
    ["a &", false], ["a && b", false], ["a | b", false], ["a \\|", false], ["a", false], ["", false],
  ];
  for (const [text, expected] of cases) {
    assert.equal(endsInOperator(text), expected, `endsInOperator(${JSON.stringify(text)})`);
  }
});

test("#2178: a block-opening keyword is refused for what it IS, not for a binary it lacks -- `for` is a "
  + "command to bash, and `no executable` sends the filer looking for a missing program", () => {
  for (const line of ["for f in a b; do", "while true; do", "if true; then", "case x in", "do", "fi", "{"]) {
    const verdict = classifyCommand(line);
    assert.equal(verdict.verdict, "prose", line);
    assert.doesNotMatch((verdict as { reason: string }).reason, /no executable/, line);
    assert.match((verdict as { reason: string }).reason, /keyword/, line);
  }
});

test("#2178 CONTROL: a token that is not a keyword and not on $PATH keeps the `no executable` reason, and `[[` "
  + "(a complete one-line command) is not treated as a block edge", () => {
  const missing = classifyCommand("definitely-not-a-binary --x", { commandExists: () => false });
  assert.match((missing as { reason: string }).reason, /no executable "definitely-not-a-binary"/);
  const test2 = classifyCommand("[[ -f x ]]", { commandExists: () => false });
  assert.match((test2 as { reason: string }).reason, /no executable "\[\["/);
});

test("#2068: the quote scanner itself, on the shapes that decide the two halves apart", () => {
  const cases: [string, boolean][] = [
    ["node -e 'const a = 1;", true],
    ["node -e 'const a = 1;'", false],
    ["npm run lint # don't skip", false],
    ["node -e 'const s = \"a\";'", false],
    ["echo \"it's fine\"", false],
    ["echo \"unterminated", true],
    ["echo \\' balanced-by-escape", false],
    ["node -e \"const s = \\\"a\\\";\"", false],
    ["curl http://example.test/page#anchor", false],
  ];
  for (const [text, expected] of cases) {
    assert.equal(endsInsideQuote(text), expected, `endsInsideQuote(${JSON.stringify(text)})`);
  }
});

test("#2088: a word starts after any bash METACHARACTER, not after whitespace alone -- `;# don't` is a "
  + "comment to bash, and reading it as an open quote swallowed the NEXT Acceptance command", () => {
  // Every row here returned `true` before the fix: the scanner walked into the comment text and the
  // apostrophe in `don't` opened a quote that never closed. Each was RUN through real bash as
  // `<row>\necho second`, and what settles each one is that bash never complained about an unmatched
  // quote -- the first five run clean and print `second`, and the last four are syntax errors about
  // something ELSE (a `(` with no `)`, a redirect with no target), which is only possible if bash had
  // already eaten the `#` and the apostrophe after it as comment text.
  const cases: [string, boolean][] = [
    ["echo first;# don't", false],
    ["echo first |# don't", false],
    ["echo first &&# don't", false],
    ["echo first &# don't", false],
    ["(echo first)# don't", false],
    ["echo first\t# don't", false],
    ["(echo first;# don't", false],
    ["echo first >#don't", false],
    ["echo first <#don't", false],
  ];
  for (const [text, expected] of cases) {
    assert.equal(endsInsideQuote(text), expected, `endsInsideQuote(${JSON.stringify(text)})`);
  }
});

test("#2088 THE CONTROLS, which are not optional: a fix that returns `false` more often passes the rows "
  + "above and breaks the repo -- these are the shapes where `#` is NOT a comment, or where there is no "
  + "comment at all and the quote is genuinely open", () => {
  const cases: [string, boolean][] = [
    // The green side must stay reachable: these already held before the fix and must still hold.
    ["echo first # don't", false],
    ["# don't", false],
    ["curl http://example.test/page#anchor", false],
    // A genuinely unclosed quote still JOINS -- the whole reason `endsInsideQuote` exists.
    ["node -e 'const a = 1;", true],
    // An apostrophe INSIDE a comment is comment text even when the comment opens at a metacharacter:
    // real bash runs this clean and prints `first`, so widening where a comment may start must not be
    // hedged into "join anyway when the comment looks unbalanced".
    ["echo first;# oops 'still open", false],
    // A quote does NOT end a word, so the `#` after one stays inside that word and is not a comment --
    // which leaves the `'` in `don't` a real opening quote. Real bash agrees: `unexpected EOF while
    // looking for matching '`.
    ["echo 'a'# don't", true],
    ["echo \"a\"# don't", true],
    // An ESCAPED metacharacter does not end a word either, so this `#` is text and the `'` opens for
    // real -- bash says `unexpected EOF` here too. THIS IS THE ROW THAT KILLS THE NEAR-MISS FIX: the
    // same metacharacter set, looked up against `text[i - 1]` instead of carried, sees a bare `;` here
    // and calls a comment where bash has none. Measured -- that mutant fails on this row alone.
    ["echo a\\;# don't", true],
  ];
  for (const [text, expected] of cases) {
    assert.equal(endsInsideQuote(text), expected, `endsInsideQuote(${JSON.stringify(text)})`);
  }
});
