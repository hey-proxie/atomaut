/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 14) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testFileArgumentsResolve } from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  deriveClosureRequirements, closureRequirementMessage, SPAWNS_GH,
} from "../acceptance-commands/command-classes-and-declarations.ts";

import {
  FIXTURE_PROJECT, LAUNCH_DIRECTORY, PADDING_LINES, REAL_FILE, TOOL_SRC, deriveDeclaredEntry,
  deriveWithHeaders, fixtureProjectFiles, spawnLineOf, spell, syntheticBoardDocument, trackInGit,
  withBoardDocumentTree, writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("#728: an ordinary command with no relocating construct is untouched", () => {
  // The list is the constructs that RELOCATE the arguments, not everything unfamiliar. A guard that
  // refused what it did not recognise would refuse every ordinary command the moment a flag was added.
  assert.deepEqual(testFileArgumentsResolve(`npx tsx --test --test-concurrency=4 ${REAL_FILE}`),
    { ok: true });
  assert.deepEqual(testFileArgumentsResolve("npm run lint"), { ok: true },
    "and a line with no `tsx --test` is never inspected at all");
});

test("#1140: `// no-token: gh` on an entry that SPAWNS gh by string is WRONG, in every spawn spelling this repo "
  + "charges and every quote -- `execFileSync(\"gh\", ...)` contains no `gh(`, which is how it held", () => {
  const gh = spell("g", "h");
  const spellings = ["execFileSync", "execSync", "execFile", "spawnSync", "spawn", "run", "npmCliInvocation"];
  const quotes = ["\"", "'", "`"];
  let examined = 0;
  for (const verb of spellings) {
    for (const quote of quotes) {
      const hits = deriveDeclaredEntry(gh, [`${verb}(${quote}${gh}${quote}, ["issue", "list"]);`]);
      assert.equal(hits.length, 1, `${verb}(${quote}${gh}${quote}, ...) must refuse; got ${JSON.stringify(hits)}`);
      assert.equal(hits[0].requirement, "token");
      assert.equal(hits[0].wrongDeclaration, true, `${verb} spawning the declared command is a wrong declaration`);
      assert.match(closureRequirementMessage(hits[0]), /declares `\/\/ no-token:` a function its own code DOES call or spawn/);
      examined++;
    }
  }
  assert.equal(examined, spellings.length * quotes.length, "every spelling and quote was driven");
});

test("#1140 CONTROL: `// no-token: gh` still HOLDS where gh is only MENTIONED -- prose in a string, an identifier "
  + "containing it, and an argument to a spawn of a DIFFERENT command -- a mention is not a use", () => {
  const gh = spell("g", "h");
  const mentions: [string, string][] = [
    ["prose", `const note = "run ${gh} issue list by hand";`],
    ["identifier", `const ${gh}ost = 1; console.log(${gh}ost);`],
    // The other command is spelled too: a literal git spawn here reads, to the tree's spawn-classification guards,
    // as this test file spawning git.
    ["a later argument", `execFileSync("${spell("gi", "t")}", ["log", "--grep", "${gh}"]);`],
    ["a bare string", `console.log("${gh}");`],
  ];
  for (const [shape, line] of mentions) {
    assert.deepEqual(deriveDeclaredEntry(gh, [line]), [], `${shape}: \`${line}\` mentions ${gh} and never spawns it`);
  }
});

test("#1449 ACCEPTANCE: an undeclared entry that spawns gh through `execFile` is charged token", () => {
  const gh = spell("g", "h");
  const dir = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    const entry = join(dir, "consumer.test.mjs");
    writeFileSync(entry, ["import { execFile } from \"node:child_process\";", `execFile("${gh}", ["issue", "list"], () => {});`].join("\n"));
    const hits = deriveClosureRequirements(entry);
    assert.deepEqual(hits.map((h) => h.requirement), ["token"], `execFile("${gh}", ...) must be charged; got ${JSON.stringify(hits)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1449 CONTROL: `execFile` of a DIFFERENT command is not charged", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    const entry = join(dir, "consumer.test.mjs");
    writeFileSync(entry, ["import { execFile } from \"node:child_process\";", `execFile("${spell("gi", "t")}", ["status"], () => {});`].join("\n"));
    assert.deepEqual(deriveClosureRequirements(entry), [], "only a gh spawn is a token requirement");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1458 CONTROL: lines inserted above publishToDraftRelease move the shape lookup, the derived hit and the "
  + "message together", () => {
  const real = syntheticBoardDocument();
  const moved = real.replace(/^function publishToDraftRelease\(/m, "// #1458 padding\n".repeat(PADDING_LINES) + "function publishToDraftRelease(");
  assert.notEqual(moved, real, "the insertion must land");
  const realLine = spawnLineOf(real);
  assert.ok(realLine !== null, "the stand-in must have the shape before a moved copy can");
  const expected = spawnLineOf(moved);
  assert.equal(expected, realLine + PADDING_LINES, "the shape lookup moves by exactly the inserted lines");
  withBoardDocumentTree(moved, (entry) => {
    const hits = deriveClosureRequirements(entry);
    assert.equal(hits.length, 1);
    const [hit] = hits;
    assert.ok(hit);
    assert.equal(hit.line, expected, "and the deriver's hit moves with it");
    assert.equal(closureRequirementMessage(hit),
      `board-document-chrome-resolver.test.ts requires token via resolveChromeBinary → board-document.ts:${expected}`);
  });
});

test("#1458 CONTROL: the shape lookup finds nothing when the function's spawns are gone, or when an earlier spawn "
  + "precedes the function -- a location that cannot be followed refuses rather than guesses", () => {
  const real = syntheticBoardDocument();
  const gh = spell("g", "h");
  const spawnsGone = real.replace(new RegExp(SPAWNS_GH.source, "g"), `execFileSync("${spell("tr", "ue")}"`)
    + `\nfunction laterSpawn() { return execFileSync("${gh}", []); }\n`;
  assert.notEqual(spawnsGone, real, "the replacement must land");
  assert.equal(spawnLineOf(spawnsGone), null,
    "no gh spawn inside publishToDraftRelease; a spawn in a LATER function is not this one");
  const earlier = real.replace(/^function publishToDraftRelease\(/m,
    `const earlier = () => execFileSync("${gh}", []);\nfunction publishToDraftRelease(`);
  assert.notEqual(earlier, real, "the insertion must land");
  assert.equal(spawnLineOf(earlier), null,
    "the deriver would report the earlier spawn, which is not publishToDraftRelease's");
});

test("#1465 ACCEPTANCE: a declaration with its reason after ` -- ` on the same line is READ, and exempts", () => {
  const { hits, messages } = deriveWithHeaders(["// no-token: checkRelease -- every input here is injected"]);
  assert.deepEqual(hits, [], `a reason beside the name is the habit ceo wants; got ${messages.join("; ")}`);
});

test("#1465 CONTROL: the bare header still exempts, and an entry with NO header is still charged", () => {
  assert.deepEqual(deriveWithHeaders(["// no-token: checkRelease"]).hits, []);
  assert.deepEqual(deriveWithHeaders([]).hits.map((h) => h.requirement), ["token"],
    "without a declaration the mixed module's spawn charges the entry -- so the two exemptions above are earned");
});

test("#1465: a `// no-token:` line the declaration grammar cannot read is REFUSED, naming the file and line", () => {
  for (const malformed of [
    "// no-token: checkRelease because the inputs are injected",
    "// no-token:",
    "// No-Token: checkRelease",
    "  // no-token: checkRelease",
  ]) {
    const { hits, messages } = deriveWithHeaders(["// an ordinary first line", malformed]);
    assert.equal(hits.length, 1, `${JSON.stringify(malformed)} must be refused, not ignored; got ${JSON.stringify(hits)}`);
    assert.equal(hits[0].requirement, "token");
    assert.equal(hits[0].line, 2, "the refusal names the line the unreadable declaration is on");
    assert.match(messages[0], /consumer\.test\.mjs:2 .*not a `\/\/ no-token:` declaration/,
      `the message names the file and line and says why; got ${messages[0]}`);
  }
  const belowReadable = deriveWithHeaders(["// no-token: gitLike", "// no-token: checkRelease because the inputs are injected"]);
  assert.equal(belowReadable.hits.length, 1, `refused even below a declaration that holds; got ${JSON.stringify(belowReadable.hits)}`);
  assert.equal(belowReadable.hits[0].line, 2, "the refusal names the unreadable line, not the first header's");
});

test("#1465: EVERY header line is verified -- a wrong SECOND declaration is named at its own line", () => {
  const cmd = spell("chec", "kRelease");
  const { hits } = deriveWithHeaders(["// no-token: safeRender2", "// no-token: checkRelease"],
    ["import { checkRelease } from \"./mixed-module.mjs\";", `${cmd}();`]);
  assert.equal(hits.length, 1, `the second declaration names a function the entry calls; got ${JSON.stringify(hits)}`);
  assert.equal(hits[0].wrongDeclaration, true);
  assert.equal(hits[0].line, 2, "flagged at the second header's own line, not the first's");
  assert.deepEqual(deriveWithHeaders(["// no-token: safeRender2", "// no-token: gitLike"]).hits, [],
    "CONTROL: two declarations that both hold exempt, as enumeration-completeness and queue-table rely on");
});

test("#1465: the one real header with a reason, row-claim-stale-rule.test.ts:1, derives no requirement and is not refused", () => {
  const file = join(TOOL_SRC, "packaging", "row-claim-stale-rule.test.ts");
  assert.match(readFileSync(file, "utf8").split("\n")[0], /^\/\/ no-token: gh -- /, "the fixture's premise: its header carries a reason");
  assert.deepEqual(deriveClosureRequirements(file), []);
});
