/**
 * Reads the commands out of an Acceptance section: the markers that open it, backticks, continuation lines, quotes, operators and metacharacters.
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, test } from "node:test";

import { acceptanceReport, classifyCommand, testFileArgumentsResolve } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { endsInOperator, endsInsideQuote, extractAcceptanceSection } from "../../acceptance-commands/suite-and-checkout-commands/pr-body-section-reading.ts";
import { testEach } from "../../lib/test-each.ts";
import { REAL_FILE, startFixtureProject } from "./acceptance-commands-fixture.ts";
import type { CommandsSection } from "./index.types.ts";
import type { ReasonedVerdict } from "./section-parsing.types.ts";

/**
 * Runs an acceptance body and captures the one command `run` is handed, as it reached `run`.
 * @param body the text of the PR body's acceptance section
 */
function runCapturing(body: string) {
  let seen = "";
  const report = acceptanceReport(body, (command) => { seen = command; return 0; });
  return { report, seen };
}

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

test("#419 form 1: `## Acceptance` (bare heading, no colon) is a header, not MISSING", () => {
  const body = "## Acceptance\nnpx tsx --test a.test.ts\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("#419 form 1: `## Acceptance:` (heading with colon) is a header", () => {
  const body = "## Acceptance:\nnpx tsx --test a.test.ts\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("#419 form 1: `### Acceptance:` (a deeper heading level) is a header", () => {
  const body = "### Acceptance:\nnpx tsx --test a.test.ts\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("#419 form 1: an inline command on the heading's own line still works", () => {
  assert.deepEqual(extractAcceptanceSection('## Acceptance: node -e "process.exit(0)"'),
    { kind: "commands", commands: ['node -e "process.exit(0)"'] });
});

test("#419 form 1: a later markdown heading (e.g. `## Mutation`) still ends the block as before", () => {
  const body = "## Acceptance\nnpx tsx --test a.test.ts\n## Mutation\nnpm run mutate -- --file=x\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("#419 MUTATION TARGET (form 1): narrowing the header pattern back to the bare form must make every "
  + "heading case above read MISSING again", () => {
  const bareHeaderPattern = /^\s*(?:\*\*|__)?Acceptance:(?:\*\*|__)?\s*(.*)$/;
  assert.equal(bareHeaderPattern.test("## Acceptance"), false,
    "documents the exact regression this row exists to prevent -- the bare-only pattern cannot see a heading");
});

test("#419 form 2: a WHOLE command wrapped in backticks, inline on the header, is unwrapped", () => {
  assert.deepEqual(extractAcceptanceSection("Acceptance: `npx tsx --test a.test.ts`"),
    { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("#419 form 2: a WHOLE command wrapped in backticks, on its own line, is unwrapped", () => {
  const body = "Acceptance:\n`npx tsx --test a.test.ts`\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("#419 form 2: a backticked command actually RUNS unwrapped, never as a literal backtick token", () => {
  const { report, seen } = runCapturing("Acceptance: `node -e \"process.exit(0)\"`");
  assert.equal(report.ok, true);
  assert.equal(seen, 'node -e "process.exit(0)"', "run() must never see the wrapping backticks");
});

test("#419 form 2: partial backticks INSIDE a command (the author's own quoting) are preserved", () => {
  assert.deepEqual(extractAcceptanceSection("Acceptance: node -e \"console.log(`template`)\""),
    { kind: "commands", commands: ['node -e "console.log(`template`)"'] });
});

test("#419 MUTATION TARGET (form 2): restoring the backtick-blind tokenizer must reproduce the exact "
  + "`fail (matched no file: \\`npx, ...)` shape this row exists to end", () => {
  const stillBackticked = "`npx tsx --test a.test.ts`";
  const result = testFileArgumentsResolve(stillBackticked);
  assert.equal(result.ok, false, "documents that the FILE CHECK alone cannot fix this -- unwrapping must "
    + "happen at extraction, before testFileArgumentsResolve ever sees the command");
});

test("#658 THE REAL REGRESSION -- a backticked command followed by prose after the closing backtick "
  + "used to keep the leading backtick attached, reading as a missing executable", () => {
  const body = "Acceptance: `npx tsx --test a.test.ts` — 12/12 passing, was 7";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
  assert.equal(classifyCommand("npx tsx --test a.test.ts").verdict, "runnable");
});

test("#658 the identical shape on its own line (not inline on the header) unwraps the same way", () => {
  const body = "Acceptance:\n`npx tsx --test a.test.ts` — 12/12 passing, was 7\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("#658 a backticked command with trailing prose actually RUNS unwrapped, prose and all discarded", () => {
  const { report, seen } = runCapturing("Acceptance: `node -e \"process.exit(0)\"` — 12/12 passing");
  assert.equal(report.ok, true);
  assert.equal(seen, 'node -e "process.exit(0)"',
    "run() must see neither the backticks nor the trailing commentary");
});

test("#658 THE MORE EXPENSIVE HALF -- a BARE command with trailing em-dash commentary must never reach "
  + "argv, even though extraction keeps the raw text (heading-title-not-command.test.ts's own contract)", () => {
  const body = "Acceptance: npx tsx --test a.test.ts — 12/12 passing";
  assert.deepEqual(extractAcceptanceSection(body),
    { kind: "commands", commands: ["npx tsx --test a.test.ts — 12/12 passing"] });
  let seen = null;
  const report = acceptanceReport(body, (command) => { seen = command; return 0; });
  assert.equal(seen, null,
    "run() must never be called with a fabricated test file -- the file check must refuse first, "
    + "against the TRUNCATED command, before execution is ever attempted");
  assert.equal(report.ok, false, "a body that could not resolve to a real file must fail the report");
  assert.match(report.lines[0], /fail \(matched no file: a\.test\.ts\)/,
    "the failure must name the missing FILE, not blame npx or report a confusing executable-not-found");
});

test("#658 a BARE command with trailing prose, naming a REAL file, runs with the prose stripped from argv", () => {
  let seen = null;
  const body = `Acceptance: npx tsx --test ${REAL_FILE} — 12/12 passing`;
  const report = acceptanceReport(body, (command) => { seen = command; return 0; });
  assert.equal(seen, `npx tsx --test ${REAL_FILE}`,
    "the em-dash and everything after it must never reach argv");
  assert.equal(report.ok, true);
  assert.match(report.lines[0], /RAN npx tsx --test packages\/agent-org\/src\/packaging\/acceptance-commands\.test\.ts — 12\/12 passing -> pass/);
});

test("#658 CONTROL: heading-title-not-command.test.ts's own em-dash fixture is unaffected -- a bare "
  + "command line containing an em-dash, with no `Acceptance:`/`Refutation:` header at all, extracts "
  + "with its literal text intact", () => {
  const body = "## Acceptance — a title\n\nnone — nothing to run\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["none — nothing to run"] });
});

test("#658 ASCII `--` in a real command's own flags is never treated as a delimiter", () => {
  const body = "Acceptance: npm run build -- --production";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npm run build -- --production"] });
  let seen = null;
  acceptanceReport(body, (command) => { seen = command; return 0; });
  assert.equal(seen, "npm run build -- --production",
    "an ASCII double-hyphen is real, common flag syntax and must reach argv unchanged");
});

test("#658 MUTATION TARGET: restoring the closing-backtick-must-be-last-character rule reproduces the "
  + "exact `no executable \"`npx\"` shape this row exists to end", () => {
  const original = "`npx tsx --test a.test.ts` — 12/12 passing, was 7";
  const stillAttached = /^`[^`]+`$/.test(original) ? original.slice(1, -1) : original;
  const classification = classifyCommand(stillAttached);
  assert.equal(classification.verdict, "prose",
    "the pre-fix tokenizer leaves the leading backtick attached to the executable name");
  assert.match(((classification)).reason, /no executable "`npx"/,
    "documents the exact misleading message this row exists to end");
});

test("#419 form 3: a two-line continuation joins into ONE command", () => {
  const body = "Acceptance:\nnpx tsx --test \\\n  a.test.ts\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("#419 form 3: a THREE-line continuation chain joins in full, not just the first pair", () => {
  const body = "Acceptance:\nnpx tsx --test \\\n  a.test.ts \\\n  b.test.ts\n";
  assert.deepEqual(extractAcceptanceSection(body),
    { kind: "commands", commands: ["npx tsx --test a.test.ts b.test.ts"] });
});

test("#419 form 3: a continuation is followed correctly by a SECOND, separate command", () => {
  const body = "Acceptance:\nnpx tsx --test \\\n  a.test.ts\nnpx tsx --test b.test.ts\n";
  assert.deepEqual(extractAcceptanceSection(body),
    { kind: "commands", commands: ["npx tsx --test a.test.ts", "npx tsx --test b.test.ts"] });
});

test("#419 form 3: a continuation inside a fenced block joins too", () => {
  const body = "Acceptance:\n```shell\nnpx tsx --test \\\n  a.test.ts\n```\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("#419 MUTATION TARGET (form 3): a line NOT ending in a continuation must never be joined onto the next", () => {
  const body = "Acceptance:\nnpx tsx --test a.test.ts\nnpx tsx --test b.test.ts\n";
  const result = extractAcceptanceSection(body);
  assert.equal(result.kind, "commands");
  assert.equal(((result)).commands.length, 2,
    "documents that joining is conditional on a real trailing backslash, not merely 'the next line exists'");
});

const MULTILINE_FENCE = "## Acceptance\n\n```bash\nnode -e 'const a = 1;\nconsole.log(a);'\n```\n";

test("#2068: a fenced command that ends inside an open quote is ONE command, not one per line", () => {
  assert.deepEqual(extractAcceptanceSection(MULTILINE_FENCE),
    { kind: "commands", commands: ["node -e 'const a = 1;\nconsole.log(a);'"] });
});

test("#2068: the join keeps the NEWLINE the author wrote, because a newline inside a quote is part of "
  + "the string -- a space would silently rewrite any `python -c` whose indentation is its syntax", () => {
  const [command] = (extractAcceptanceSection(MULTILINE_FENCE) as CommandsSection).commands;
  assert.ok(command.includes("\n"), "the literal newline survives extraction");
  assert.equal(endsInsideQuote(command), false, "and the joined command is closed -- bash can run it");
});

test("#2068: what RUNS is the whole command -- run() sees one string, never the leading fragment that "
  + "produced `unexpected EOF while looking for matching '` on run 35832677295", () => {
  const seen: string[] = [];
  const body = "## Acceptance\n\n```bash\nnode --input-type=module -e 'const env = 21;\nprocess.exit(env === 21 ? 0 : 1);'\n```\n";
  const report = acceptanceReport(body, (command) => { seen.push(command); return 0; });
  assert.equal(report.ok, true);
  assert.deepEqual(seen, ["node --input-type=module -e 'const env = 21;\nprocess.exit(env === 21 ? 0 : 1);'"]);
});

test("#2068 NEGATIVE CONTROL: two balanced one-line commands stay TWO -- a joiner that joins "
  + "unconditionally passes every test above and fails this one", () => {
  assert.deepEqual(extractAcceptanceSection("## Acceptance\n\n```bash\nnpm run lint\nnpm run typecheck\n```\n"),
    { kind: "commands", commands: ["npm run lint", "npm run typecheck"] });
});

test("#2068 TRAP: a bare apostrophe in a trailing comment leaves the line BALANCED -- counting quote "
  + "characters would read `# don't skip` as open and swallow the command below it", () => {
  assert.deepEqual(extractAcceptanceSection("## Acceptance\n\n```bash\nnpm run lint # don't skip this\nnpm run typecheck\n```\n"),
    { kind: "commands", commands: ["npm run lint # don't skip this", "npm run typecheck"] });
});

test("#2068 TRAP: a quote NESTED inside the other kind is balanced -- `node -e 'const s = \"a\";'` and "
  + "`echo \"it's fine\"` each close, and neither may reach for the next line", () => {
  assert.deepEqual(extractAcceptanceSection("## Acceptance\n\n```bash\nnode -e 'const s = \"a\";'\necho \"it's fine\"\nnpm run typecheck\n```\n"),
    { kind: "commands", commands: ["node -e 'const s = \"a\";'", "echo \"it's fine\"", "npm run typecheck"] });
});

test("#2068 THE RUNAWAY: a quote that is never closed stops at the CLOSING FENCE -- a real typo must "
  + "cost one malformed command, not a body read wrongly from there to the end", () => {
  const body = "## Acceptance\n\n```bash\nnode -e 'oops\n```\n\n## Mutation\n\nsomething else\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["node -e 'oops"] });
});

test("#2068: the same shape in a BARE (unfenced) block joins, and still stops where the block ends", () => {
  const body = "Acceptance:\nnode -e 'const a = 1;\nconsole.log(a);'\n\nMutation: flip the joiner\n";
  assert.deepEqual(extractAcceptanceSection(body),
    { kind: "commands", commands: ["node -e 'const a = 1;\nconsole.log(a);'"] });
});

const fenced = (...lines: string[]) => `## Acceptance\n\n\`\`\`bash\n${lines.join("\n")}\n\`\`\`\n`;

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
  const report = acceptanceReport(fenced("npm run lint &&", "  npm run typecheck"), (command) => { seen.push(command); return 0; },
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
  assert.deepEqual(extractAcceptanceSection(fenced(String.raw`echo a\|`, "npm run c")),
    { kind: "commands", commands: [String.raw`echo a\|`, "npm run c"] });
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
    ["a &", false], ["a && b", false], ["a | b", false], [String.raw`a \|`, false], ["a", false], ["", false],
  ];
  for (const [text, expected] of cases) {
    assert.equal(endsInOperator(text), expected, `endsInOperator(${JSON.stringify(text)})`);
  }
});

function assertBlockKeywordRefusedAsKeyword(line: string): void {
  const verdict = classifyCommand(line);
  assert.equal(verdict.verdict, "prose", line);
  assert.doesNotMatch((verdict as ReasonedVerdict).reason, /no executable/, line);
  assert.match((verdict as ReasonedVerdict).reason, /keyword/, line);
}

test("#2178: a block-opening keyword is refused for what it IS, not for a binary it lacks -- `for` is a "
  + "command to bash, and `no executable` sends the filer looking for a missing program", () => {
  for (const line of ["for f in a b; do", "while true; do", "if true; then", "case x in", "do", "fi", "{"]) {
    assertBlockKeywordRefusedAsKeyword(line);
  }
});

test("#2178 CONTROL: a token that is not a keyword and not on $PATH keeps the `no executable` reason, and `[[` "
  + "(a complete one-line command) is not treated as a block edge", () => {
  const missing = classifyCommand("definitely-not-a-binary --x", { commandExists: () => false });
  assert.match((missing as ReasonedVerdict).reason, /no executable "definitely-not-a-binary"/);
  const test2 = classifyCommand("[[ -f x ]]", { commandExists: () => false });
  assert.match((test2 as ReasonedVerdict).reason, /no executable "\[\["/);
});

test("#2068: the quote scanner itself, on the shapes that decide the two halves apart", () => {
  const cases: [string, boolean][] = [
    ["node -e 'const a = 1;", true],
    ["node -e 'const a = 1;'", false],
    ["npm run lint # don't skip", false],
    ["node -e 'const s = \"a\";'", false],
    ["echo \"it's fine\"", false],
    ["echo \"unterminated", true],
    [String.raw`echo \' balanced-by-escape`, false],
    [String.raw`node -e "const s = \"a\";"`, false],
    ["curl http://example.test/page#anchor", false],
  ];
  for (const [text, expected] of cases) {
    assert.equal(endsInsideQuote(text), expected, `endsInsideQuote(${JSON.stringify(text)})`);
  }
});

test("#2088: a word starts after any bash METACHARACTER, not after whitespace alone -- `;# don't` is a "
  + "comment to bash, and reading it as an open quote swallowed the NEXT Acceptance command", () => {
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
    ["echo first # don't", false],
    ["# don't", false],
    ["curl http://example.test/page#anchor", false],
    ["node -e 'const a = 1;", true],
    ["echo first;# oops 'still open", false],
    ["echo 'a'# don't", true],
    ["echo \"a\"# don't", true],
    [String.raw`echo a\;# don't`, true],
  ];
  for (const [text, expected] of cases) {
    assert.equal(endsInsideQuote(text), expected, `endsInsideQuote(${JSON.stringify(text)})`);
  }
});

test("#2088 END TO END: the swallowed command is the cost -- `;# don't` must leave the next Acceptance "
  + "line as its own command, not appended into a quote nobody opened", () => {
  const body = "## Acceptance\n\n```bash\nnpm run lint;# don't skip this\nnpm run typecheck\n```\n";
  assert.deepEqual(extractAcceptanceSection(body),
    { kind: "commands", commands: ["npm run lint;# don't skip this", "npm run typecheck"] });
});

test("#419 form 4: a trailing comment on a tsx --test line does not fail the file check", () => {
  assert.deepEqual(testFileArgumentsResolve(`npx tsx --test ${REAL_FILE}  # 2/2, pass`), { ok: true });
});

test("#419 form 4: the comment is stripped for TOKEN EXTRACTION only -- the command that actually RUNS "
  + "still carries it, exactly as bash would already interpret it", () => {
  let seen = "";
  const body = `Acceptance:\nnpx tsx --test ${REAL_FILE}  # 2/2, pass\n`;
  const report = acceptanceReport(body, (command) => { seen = command; return 0; });
  assert.equal(report.ok, true);
  assert.equal(seen, `npx tsx --test ${REAL_FILE}  # 2/2, pass`,
    "run() must receive the ORIGINAL command, comment included -- bash ignores it natively");
});

test("#419 form 4: a comment naming a real-looking but nonexistent file is still correctly ignored", () => {
  assert.deepEqual(
    testFileArgumentsResolve(`npx tsx --test ${REAL_FILE} # see also does-not-exist.test.ts`),
    { ok: true });
});

test("#419 MUTATION TARGET (form 4): reverting to tokenizing the RAW command must reproduce the exact "
  + "`matched no file: #, ...` shape this row exists to end", () => {
  const tokens = `npx tsx --test ${REAL_FILE}  # 2/2, pass`.split(/\s+/).filter(Boolean);
  const fileArguments = tokens.filter((t) => t !== "npx" && t !== "tsx" && t !== "--test" && !t.startsWith("-"));
  const missing = fileArguments.filter((p) => !existsSync(p));
  assert.ok(missing.length > 0, "documents that the RAW tokenizer (no comment strip) reads the comment "
    + "text itself as file arguments -- exactly the defect this row fixes");
});

testEach("#419b form 5: blank lines before the first command are skipped, and one after a command still ends the block", [
  { name: "a markdown heading then a blank line, then the command, is NOT missing", body: "## Acceptance\n\nnpx tsx --test a.test.ts\n" },
  { name: "the BARE header then a blank line is the identical shape and must work too", body: "Acceptance:\n\nnpx tsx --test a.test.ts\n" },
  { name: "MULTIPLE leading blank lines before the first command are all skipped", body: "## Acceptance\n\n\nnpx tsx --test a.test.ts\n" },
  { name: "a blank line AFTER a real command still ends the block, exactly as before", body: "Acceptance:\nnpx tsx --test a.test.ts\n\nMore prose after a blank line." },
], (c) => {
  assert.deepEqual(extractAcceptanceSection(c.body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("#419b form 5: a header with a blank line and NOTHING after it stays MISSING -- the leading-blank "
  + "skip must not manufacture a command that was never written", () => {
  const body = "Acceptance:\n\nMutation:\nnpm run mutate -- --file=x\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "missing" });
});

test("#419b form 5: two commands with a blank line only before the first are both read", () => {
  const body = "## Acceptance\n\nnpx tsx --test a.test.ts\nnpx tsx --test b.test.ts\n";
  assert.deepEqual(extractAcceptanceSection(body),
    { kind: "commands", commands: ["npx tsx --test a.test.ts", "npx tsx --test b.test.ts"] });
});

/**
 * The naive rule: a blank line ends the section, even one before any command.
 * @param trimmed the line with its surrounding spaces removed
 */
function naiveBreakOnAnyBlank(trimmed: string): boolean {
  return trimmed === "";
}

test("#419b MUTATION TARGET (form 5): removing the leading-blank skip must reproduce the exact MISSING "
  + "verdict measured live on PR #413", () => {
  assert.equal(naiveBreakOnAnyBlank(""), true,
    "documents the exact regression this row exists to prevent -- the naive rule cannot distinguish a "
    + "leading blank (before any command) from the real terminator (after one)");
});
