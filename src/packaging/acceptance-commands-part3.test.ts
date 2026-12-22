/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 3) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import {
  classifyCommand, acceptanceReport, testFileArgumentsResolve,
} from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  extractAcceptanceSection, endsInsideQuote,
} from "../acceptance-commands/suite-and-checkout-commands.ts";

import {
  FIXTURE_PROJECT, LAUNCH_DIRECTORY, MULTILINE_FENCE, REAL_FILE, fixtureProjectFiles,
  runCapturing, trackInGit, writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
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
  // Extraction stays literal -- this is the SAME rule heading-title-not-command.test.ts already pins for
  // a bare "none — nothing to run" command line, so this row's fix must not special-case away from it.
  assert.deepEqual(extractAcceptanceSection(body),
    { kind: "commands", commands: ["npx tsx --test a.test.ts — 12/12 passing"] });
  let seen = null;
  const report = acceptanceReport(body, (cmd) => { seen = cmd; return 0; });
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
  const report = acceptanceReport(body, (cmd) => { seen = cmd; return 0; });
  assert.equal(seen, `npx tsx --test ${REAL_FILE}`,
    "the em-dash and everything after it must never reach argv");
  assert.equal(report.ok, true);
  // The REPORTED line still shows the ORIGINAL text, em-dash and all -- an author sees exactly what they
  // wrote, not a silently-edited version, even though a different string was what actually ran.
  assert.match(report.lines[0], /RAN npx tsx --test packages\/agent-org\/src\/packaging\/acceptance-commands\.test\.ts — 12\/12 passing -> pass/);
});

test("#658 CONTROL: heading-title-not-command.test.ts's own em-dash fixture is unaffected -- a bare "
  + "command line containing an em-dash, with no `Acceptance:`/`Refutation:` header at all, extracts "
  + "with its literal text intact", () => {
  // Reproduces that file's own fixture shape here too, so a future change to stripTrailingCommentary's
  // call site cannot silently regress this without a failure in THIS file as well as that one.
  const body = "## Acceptance — a title\n\nnone — nothing to run\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["none — nothing to run"] });
});

test("#658 ASCII `--` in a real command's own flags is never treated as a delimiter", () => {
  const body = "Acceptance: npm run build -- --production";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npm run build -- --production"] });
  let seen = null;
  acceptanceReport(body, (cmd) => { seen = cmd; return 0; });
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
  assert.match((/** @type {{reason:string}} */(classification)).reason, /no executable "`npx"/,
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
  assert.equal((/** @type {{commands:string[]}} */(result)).commands.length, 2,
    "documents that joining is conditional on a real trailing backslash, not merely 'the next line exists'");
});

test("#2068: a fenced command that ends inside an open quote is ONE command, not one per line", () => {
  assert.deepEqual(extractAcceptanceSection(MULTILINE_FENCE),
    { kind: "commands", commands: ["node -e 'const a = 1;\nconsole.log(a);'"] });
});

test("#2068: the join keeps the NEWLINE the author wrote, because a newline inside a quote is part of "
  + "the string -- a space would silently rewrite any `python -c` whose indentation is its syntax", () => {
  const [command] = (extractAcceptanceSection(MULTILINE_FENCE) as { commands: string[] }).commands;
  assert.ok(command.includes("\n"), "the literal newline survives extraction");
  assert.equal(endsInsideQuote(command), false, "and the joined command is closed -- bash can run it");
});

test("#2068: what RUNS is the whole command -- run() sees one string, never the leading fragment that "
  + "produced `unexpected EOF while looking for matching '` on run 35832677295", () => {
  const seen: string[] = [];
  const body = "## Acceptance\n\n```bash\nnode --input-type=module -e 'const env = 21;\nprocess.exit(env === 21 ? 0 : 1);'\n```\n";
  const report = acceptanceReport(body, (cmd) => { seen.push(cmd); return 0; });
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
