/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 13) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { testFileArgumentsResolve } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { extractAcceptanceSection } from "../acceptance-commands/suite-and-checkout-commands.ts";
import {
  hasFullHistoryDeclaration, deriveClosureRequirements, closureRequirementMessage,
} from "../acceptance-commands/command-classes-and-declarations.ts";

import {
  FIXTURE_PROJECT, HISTORY_CMD, LAUNCH_DIRECTORY, MERGE_GUARD_TEST, REAL_FILE, TOOL_SRC,
  fixtureProjectFiles, trackInGit, writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("#1035: OUTSIDE the section is unchanged -- the documented placement must keep working exactly", () => {
  const body = `History: full\n\n## Acceptance\n\n\`\`\`bash\n${HISTORY_CMD}\n\`\`\`\n`;
  assert.deepEqual((extractAcceptanceSection(body) as { commands: string[] }).commands, [HISTORY_CMD]);
  assert.equal(hasFullHistoryDeclaration(body), true);
});

test("#1035: a line that merely MENTIONS history is still a command -- the skip is anchored to the exact "
  + "declaration, not to the word", () => {
  // The declaration's own pattern is anchored (`^\s*History:\s*full\s*$`), and this asserts the skip
  // inherits that rather than widening it. A skip that swallowed any line containing "History" would
  // silently drop a real command, which is the same defect pointed the other way.
  const body = "## Acceptance\n\nnode scripts/x.mjs --History: full-run\n";
  assert.deepEqual((extractAcceptanceSection(body) as { commands: string[] }).commands,
    ["node scripts/x.mjs --History: full-run"]);
});

test("#1035: `History: full` as the ONLY thing in the section is MISSING, not a command", () => {
  // The honest verdict: an author who wrote a declaration and no command has named no acceptance, and
  // `missing` is the refusal that says so. Reading it as a command said "every command was refused",
  // which sends them to look at a command they never wrote.
  assert.equal(extractAcceptanceSection("## Acceptance\n\nHistory: full\n").kind, "missing");
});

test("#1036: a BOLDED declaration is honoured and does not eat the command -- `commandLinesAfter`'s own "
  + "stop rule six lines below already tolerates the wrapper", () => {
  // worker-capture's finding on #1035's own fix. `HISTORY_FULL_PATTERN` was strict where
  // `SECTION_FIELD_NAMES`'s rule three lines away is not (`^(?:\*\*|__)?${name}:(?:\*\*|__)?`), so
  // `**History: full**` -- a spelling these bodies reach for constantly -- was recognised NOWHERE: the
  // checkout stayed shallow AND the line became a command that terminated the scan, reproducing the exact
  // pair of misleading messages in the commit that fixed them.
  for (const decl of ["**History: full**", "__History: full__"]) {
    const body = `## Acceptance\n\n${decl}\n\n\`\`\`bash\n${HISTORY_CMD}\n\`\`\`\n`;
    assert.equal(hasFullHistoryDeclaration(body), true, `${decl} must be honoured`);
    assert.deepEqual((extractAcceptanceSection(body) as { commands: string[] }).commands, [HISTORY_CMD],
      `${decl} must not become the command`);
  }
});

test("#1036: a NEAR-MISS is skipped but NOT honoured -- one refusal, and it names the real problem", () => {
  // `History: full.` is not the declaration, so the checkout stays shallow and the command is refused for
  // needing `history` -- which is followable. What it must not also do is become a command and terminate
  // the scan, because then the only refusal is about a line the author wrote as a declaration, and the
  // real command never enters the list at all.
  for (const decl of ["History: full.", "History: shallow", "**History: full** — and why"]) {
    const body = `## Acceptance\n\n${decl}\n\n\`\`\`bash\n${HISTORY_CMD}\n\`\`\`\n`;
    assert.equal(hasFullHistoryDeclaration(body), false, `${decl} is not the declaration`);
    assert.deepEqual((extractAcceptanceSection(body) as { commands: string[] }).commands, [HISTORY_CMD],
      `${decl} must not become the command either`);
  }
});

test("#1036: the tolerance is for the WRAPPER, never for surrounding text -- a real command mentioning "
  + "History is still a command", () => {
  // The mutation guard for the widening. An unanchored or word-based skip would swallow this line, which
  // is the same defect pointed the other way: a check that silently drops a real command.
  const body = "## Acceptance\n\nnode scripts/x.mjs --History: full-run\n";
  assert.deepEqual((extractAcceptanceSection(body) as { commands: string[] }).commands,
    ["node scripts/x.mjs --History: full-run"]);
  assert.equal(hasFullHistoryDeclaration(body), false);
});

test("#1116: a closure refusal names `// no-token:` when that declaration would actually hold", () => {
  const hits = deriveClosureRequirements(MERGE_GUARD_TEST);
  const token = hits.find((h: { requirement: string }) => h.requirement === "token");
  assert.ok(token, "merge-guard.test.ts reaches `gh` through mergeReadiness -- if this is empty the "
    + "fixture has changed and the rest of this test proves nothing");
  const message = closureRequirementMessage(token);

  // A11-160 (step 5): `mergeReadiness` no longer reaches a `gh` helper of core's (the guard's lookups are the code host's), so the chain ends where the test still reaches `gh`. It ended at the ready-label audit until step 9 moved that audit's reads (the chain now
  // goes on through `labelsToStrip` to wherever core still reaches `gh`, which moves again as the last callers go): the hops that are asked about here are the first four, and a file at the end.
  assert.match(message, /via mergeReadiness → closingClaimReasons → claimStatus → READY_LABEL → .+\.ts:\d+/, "the chain is still named -- the fault half is kept");
  assert.match(message, /may declare `\/\/ no-token: \w+`/,
    "and the REMEDY is named, with the function to declare. Without this an author learns the mechanism "
    + "exists only by getting it wrong, which is the one path that reports it");
  assert.match(message, /every input it passes is injected/,
    "and the CONDITION under which it applies, because the declaration is a claim about the test and not "
    + "a way past the check");
});

test("#1116: the remedy is NOT offered on a declaration already judged wrong", () => {
  // worker-judge's pin. `hit.wrongDeclaration` short-circuits, which is right -- telling somebody to add
  // a declaration they have just been told is wrong is #1059 twice over -- but NOTHING HELD IT, so a
  // future edit could start doing exactly that. Driven over the shape rather than a real file, because
  // no tracked file carries a wrong declaration and one planted here would be a fixture of the defect.
  const wrong = { requirement: "token" as const, file: "x.mjs", line: 1, wrongDeclaration: true,
    chain: [MERGE_GUARD_TEST, join(TOOL_SRC, "merge-guard.ts")] };
  const message = closureRequirementMessage(wrong);
  assert.match(message, /DOES call/, "the wrong-declaration refusal itself is unchanged");
  assert.doesNotMatch(message, /may declare/,
    "and it must NOT then suggest declaring the same thing -- advice that contradicts the sentence it is "
    + "attached to is worse than none");
});

test("#1116: the remedy names the DISCRIMINATING condition, not only the mechanical one", () => {
  // worker-judge's should-fix, and #1009 is the counter-example with an author attached: every input was
  // injected and `gh` never executed, so "if every input it passes is injected" was SATISFIED and the
  // declaration would still have been wrong. The mechanical precondition does not discriminate the case
  // it needs to discriminate.
  const token = deriveClosureRequirements(MERGE_GUARD_TEST)
    .find((h: { requirement: string }) => h.requirement === "token");
  assert.ok(token, "the fixture must still reach `gh`, or this proves nothing");
  const message = closureRequirementMessage(token);
  assert.match(message, /not part of what this file tests/,
    "the question a checker cannot answer must be asked of the author");
  assert.match(message, /unit test wearing a consumer test's name/,
    "and the exception must be NAMED -- a remedy offered without it is how a verified-true flag gets "
    + "taken by an author under a red CI");
});

test("#1116: the remedy is offered only when it would HOLD — advice a reader cannot follow is worse than none", () => {
  // #1059's shape: `doctor`'s `next:` line once sent a reader to a script that had just refused them.
  // The suggestion is checked against the entry's own comment-stripped code before it is made, so a file
  // that really does call the function is never told to declare that it does not.
  const already = deriveClosureRequirements(join(TOOL_SRC, "wake-orphaned-handoff.test.ts"));
  assert.deepEqual(already, [],
    "this file already declares `// no-token: gh`, so it has no token requirement to be advised about -- "
    + "the control that the advice is not simply appended to everything");
});

test("#728: a piped line is REFUSED as unparseable, never reported as missing files", () => {
  const result = testFileArgumentsResolve("node packages/guards/src/tree-wide-guards.mjs | xargs npx tsx --test");
  assert.deepEqual(result, { ok: false, unparseable: "a pipe" },
    "the pipe form must name the construct rather than assert about the filesystem: `node`, `|` and "
    + "`xargs` are not files the author asked for, and one of them is not a filename at all");
});

test("#728: the constructs are NAMED, because a message has to be followable", () => {
  // "it contains a pipe" sends the reader to the right character; "cannot parse" sends them to re-read
  // the whole line. Each construct relocates the arguments in a different way and each says which.
  const named = (command: string) => {
    const resolution = testFileArgumentsResolve(command);
    return "unparseable" in resolution ? resolution.unparseable : null;
  };
  assert.equal(named("a | xargs npx tsx --test"), "a pipe");
  assert.equal(named("a && npx tsx --test x.test.ts"), "an `&&`");
  assert.equal(named("a || npx tsx --test x.test.ts"), "a `||`");
  assert.equal(named("npx tsx --test $(ls) "), "a subshell");
  assert.equal(named("npx tsx --test x.test.ts > out.txt"), "a redirection");
  assert.equal(named("a ; npx tsx --test x.test.ts"), "a `;`");
});

test("#728 THE CONTROL: the guard #419 built still discriminates -- this must not pass by refusing less", () => {
  // A fix that stopped reporting shell words by reporting NOTHING would satisfy the row's first line
  // and kill the check. These two are the row's own positive control, and they are why its open-check
  // reads as a measurement rather than a guess.
  const missing = testFileArgumentsResolve("npx tsx --test packages/lab/src/definitely-not-here.test.ts");
  assert.deepEqual(missing, { ok: false, missing: ["packages/lab/src/definitely-not-here.test.ts"] },
    "a genuinely missing file must still be named");
  assert.deepEqual(testFileArgumentsResolve(`npx tsx --test ${REAL_FILE}`), { ok: true },
    "and a real file must still pass");
});
