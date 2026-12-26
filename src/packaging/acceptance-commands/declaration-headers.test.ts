/**
 * Declarations in an entry's header and block comments (`no-token`), and what a test's imports reach.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BoardEntryBody } from "./declaration-headers.types.ts";
import { deriveClosureRequirements, closureRequirementMessage, SPAWNS_GH } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { startFixtureProject, spell, BOARD_STYLE_FIXTURE, BOARD_DOCUMENT, spawnLineOf, syntheticBoardDocument, temporaryFixture, writeSyntheticMixedModule, reader } from "./acceptance-commands-fixture.ts";

const THIS_FILE = fileURLToPath(import.meta.url);

const TOOL_SRC = resolve(THIS_FILE, "..", "..", "..");

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

function assertDeclaredSpawnIsWrong(verb: string, quote: string, gh: string): void {
  const hits = deriveDeclaredEntry(gh, [`${verb}(${quote}${gh}${quote}, ["issue", "list"]);`]);
  assert.equal(hits.length, 1, `${verb}(${quote}${gh}${quote}, ...) must refuse; got ${JSON.stringify(hits)}`);
  assert.equal(hits[0].requirement, "token");
  assert.equal(hits[0].wrongDeclaration, true, `${verb} spawning the declared command is a wrong declaration`);
  assert.match(closureRequirementMessage(hits[0]), /declares `\/\/ no-token:` a function its own code DOES call or spawn/);
}

/**
 * An entry declaring `// no-token: <name>` whose own code is the given lines, derived in a scratch directory.
 * @param name the command the declaration names
 * @param lines the entry's own code, one source line each
 */
function deriveDeclaredEntry(name: string, lines: string[]) {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    const entry = writeDeclaredEntry(directory, name, lines);
    return deriveClosureRequirements(entry);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function writeDeclaredEntry(directory: string, name: string, lines: string[]): string {
  const entry = join(directory, "consumer.test.mjs");
  writeFileSync(entry, [`// no-token: ${name}`, "import { execFileSync, execSync, execFile, spawnSync, spawn } from \"node:child_process\";", ...lines].join("\n"));
  return entry;
}

test("#1140: `// no-token: gh` on an entry that SPAWNS gh by string is WRONG, in every spawn spelling this repo "
  + "charges and every quote -- `execFileSync(\"gh\", ...)` contains no `gh(`, which is how it held", () => {
  const gh = spell("g", "h");
  const spellings = ["execFileSync", "execSync", "execFile", "spawnSync", "spawn", "run", "npmCliInvocation"];
  const quotes = ["\"", "'", "`"];
  let examined = 0;
  for (const verb of spellings) {
    for (const quote of quotes) {
      assertDeclaredSpawnIsWrong(verb, quote, gh);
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
    ["a later argument", `execFileSync("${spell("gi", "t")}", ["log", "--grep", "${gh}"]);`],
    ["a bare string", `console.log("${gh}");`],
  ];
  for (const [shape, line] of mentions) {
    assert.deepEqual(deriveDeclaredEntry(gh, [line]), [], `${shape}: \`${line}\` mentions ${gh} and never spawns it`);
  }
});

function assertExecFileOfGhIsCharged(directory: string, gh: string): void {
  const entry = join(directory, "consumer.test.mjs");
  writeFileSync(entry, ["import { execFile } from \"node:child_process\";", `execFile("${gh}", ["issue", "list"], () => {});`].join("\n"));
  const hits = deriveClosureRequirements(entry);
  assert.deepEqual(hits.map((h) => h.requirement), ["token"], `execFile("${gh}", ...) must be charged; got ${JSON.stringify(hits)}`);
}

test("#1449 ACCEPTANCE: an undeclared entry that spawns gh through `execFile` is charged token", () => {
  const gh = spell("g", "h");
  const directory = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    assertExecFileOfGhIsCharged(directory, gh);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertExecFileOfOtherCommandIsUncharged(directory: string): void {
  const entry = join(directory, "consumer.test.mjs");
  writeFileSync(entry, ["import { execFile } from \"node:child_process\";", `execFile("${spell("gi", "t")}", ["status"], () => {});`].join("\n"));
  assert.deepEqual(deriveClosureRequirements(entry), [], "only a gh spawn is a token requirement");
}

test("#1449 CONTROL: `execFile` of a DIFFERENT command is not charged", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    assertExecFileOfOtherCommandIsUncharged(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** How many lines the moved control inserts above `publishToDraftRelease`. */
const PADDING_LINES = 7;

/**
 * A temporary tree holding `board-document-chrome-resolver.test.ts` and a given `board-document.ts`.
 * @param boardDocument the source written to the board document's path in the tree
 * @param body receives the path of the copied entry test, and its result is returned
 */
function withBoardDocumentTree<T>(boardDocument: string, body: BoardEntryBody<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-1458-"));
  try {
    const entry = seedBoardDocumentTree(directory, boardDocument);
    return body(entry);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function seedBoardDocumentTree(directory: string, boardDocument: string): string {
  mkdirSync(join(directory, "scripts"), { recursive: true });
  mkdirSync(join(directory, "packages/agent-org/src"), { recursive: true });
  mkdirSync(join(directory, "packages/agent-org/src/board"), { recursive: true });
  mkdirSync(join(directory, "packages/lab/src/packaging"), { recursive: true });
  writeFileSync(join(directory, BOARD_DOCUMENT), boardDocument);
  const entry = join(directory, BOARD_STYLE_FIXTURE);
  writeFileSync(entry, readFileSync(BOARD_STYLE_FIXTURE, "utf8"));
  return entry;
}

test("#1458 CONTROL: lines inserted above publishToDraftRelease move the shape lookup, the derived hit and the "
  + "message together", () => {
  const real = syntheticBoardDocument();
  const moved = real.replace(/^function publishToDraftRelease\(/m, () => "// #1458 padding\n".repeat(PADDING_LINES) + "function publishToDraftRelease(");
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
  const spawnsGone = real.replace(new RegExp(SPAWNS_GH.source, "g"), () => `execFileSync("${spell("tr", "ue")}"`)
    + `\nfunction laterSpawn() { return execFileSync("${gh}", []); }\n`;
  assert.notEqual(spawnsGone, real, "the replacement must land");
  assert.equal(spawnLineOf(spawnsGone), null,
    "no gh spawn inside publishToDraftRelease; a spawn in a LATER function is not this one");
  const earlier = real.replace(/^function publishToDraftRelease\(/m,
    () => `const earlier = () => execFileSync("${gh}", []);\nfunction publishToDraftRelease(`);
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

function assertMalformedDeclarationRefused(malformed: string): void {
  const { hits, messages } = deriveWithHeaders(["// an ordinary first line", malformed]);
  assert.equal(hits.length, 1, `${JSON.stringify(malformed)} must be refused, not ignored; got ${JSON.stringify(hits)}`);
  assert.equal(hits[0].requirement, "token");
  assert.equal(hits[0].line, 2, "the refusal names the line the unreadable declaration is on");
  assert.match(messages[0], /consumer\.test\.mjs:2 .*not a `\/\/ no-token:` declaration/,
    `the message names the file and line and says why; got ${messages[0]}`);
}

function deriveWithHeaders(headers: string[], extraCode: string[] = []) {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-1465-"));
  try {
    return hitsAndMessages(writeHeaderEntry(directory, headers, extraCode));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function writeHeaderEntry(directory: string, headers: string[], extraCode: string[]): string {
  writeSyntheticMixedModule(directory, "checkRelease");
  const entry = join(directory, "consumer.test.mjs");
  writeFileSync(entry, [...headers, "import { safeRender } from \"./mixed-module.mjs\";", "safeRender(1);", ...extraCode].join("\n"));
  return entry;
}

function hitsAndMessages(entry: string) {
  const hits = deriveClosureRequirements(entry);
  return { hits, messages: hits.map(closureRequirementMessage) };
}

test("#1465: a `// no-token:` line the declaration grammar cannot read is REFUSED, naming the file and line", () => {
  for (const malformed of [
    "// no-token: checkRelease because the inputs are injected",
    "// no-token:",
    "// No-Token: checkRelease",
    "  // no-token: checkRelease",
  ]) {
    assertMalformedDeclarationRefused(malformed);
  }
  const belowReadable = deriveWithHeaders(["// no-token: gitLike", "// no-token: checkRelease because the inputs are injected"]);
  assert.equal(belowReadable.hits.length, 1, `refused even below a declaration that holds; got ${JSON.stringify(belowReadable.hits)}`);
  assert.equal(belowReadable.hits[0].line, 2, "the refusal names the unreadable line, not the first header's");
});

test("#1465: EVERY header line is verified -- a wrong SECOND declaration is named at its own line", () => {
  const command = spell("chec", "kRelease");
  const { hits } = deriveWithHeaders(["// no-token: safeRender2", "// no-token: checkRelease"],
    ["import { checkRelease } from \"./mixed-module.mjs\";", `${command}();`]);
  assert.equal(hits.length, 1, `the second declaration names a function the entry calls; got ${JSON.stringify(hits)}`);
  assert.equal(hits[0].wrongDeclaration, true);
  assert.equal(hits[0].line, 2, "flagged at the second header's own line, not the first's");
  assert.deepEqual(deriveWithHeaders(["// no-token: safeRender2", "// no-token: gitLike"]).hits, [],
    "CONTROL: two declarations that both hold exempt, as enumeration-completeness and queue-table rely on");
});

test("#1465: the one real header with a reason, row-claim-stale-rule.test.ts, derives no requirement and is not refused", () => {
  const file = join(TOOL_SRC, "packaging", "row-claim", "row-claim-stale-rule.test.ts");
  assert.match(readFileSync(file, "utf8").split("\nimport ", 1)[0], /^\/\/ no-token: gh -- /m, "the fixture's premise: its header carries a reason");
  assert.deepEqual(deriveClosureRequirements(file), []);
});

test("HEY-193 ACCEPTANCE: a declaration in a block-comment header is READ, and exempts", () => {
  for (const headers of [
    ["/**", " * no-token: checkRelease -- every input here is injected", " */"],
    ["/** no-token: checkRelease -- every input here is injected */"],
    ["/** no-token: checkRelease */"],
    ["/* no-token: checkRelease */"],
  ]) {
    const { hits, messages } = deriveWithHeaders(headers);
    assert.deepEqual(hits, [], `${JSON.stringify(headers)} must exempt; got ${messages.join("; ")}`);
  }
});

test("HEY-193: a block-comment declaration is VERIFIED, not trusted -- naming a function the entry calls is wrong at its line", () => {
  const { hits } = deriveWithHeaders(["/**", " * no-token: checkRelease", " */"],
    ["import { checkRelease } from \"./mixed-module.mjs\";", `${spell("chec", "kRelease")}();`]);
  assert.equal(hits.length, 1, `got ${JSON.stringify(hits)}`);
  assert.equal(hits[0].requirement, "token");
  assert.equal(hits[0].wrongDeclaration, true);
  assert.equal(hits[0].line, 2);
});

test("HEY-193: a block line that starts like a declaration and cannot be read is REFUSED, never ignored", () => {
  const malformed = [
    " * no-token: checkRelease because the inputs are injected",
    " * No-Token: checkRelease",
    "   * no-token: checkRelease",
    "/** no-token: */",
    "/** no-token: checkRelease -- injected */ call();",
  ];
  const refused = malformed.map((line) => deriveWithHeaders(["/**", line, " */"]));
  assert.deepEqual(refused.map(({ hits }) => hits.map((h) => [h.requirement, h.line, h.malformedDeclaration])), malformed.map(() => [["token", 2, true]]));
  assert.deepEqual(refused.map(({ messages }) => /consumer\.test\.mjs:2 .*not a `\/\/ no-token:` declaration/.test(messages[0])), malformed.map(() => true));
});

test("HEY-193 CONTROL: a JSDoc line that only mentions the word is the ordinary charge, neither read nor refused", () => {
  const hits = deriveWithHeaders(["/**", " * the no-token: header is read below", " */"]).hits;
  assert.deepEqual(hits.map((h) => [h.requirement, h.malformedDeclaration, h.wrongDeclaration]), [["token", undefined, undefined]]);
});

test("HEY-193: the real block-comment headers of ticket-text.test.ts and hook-repo-file-route.test.ts derive no token requirement", () => {
  for (const file of [join(TOOL_SRC, "mcp", "tickets", "ticket-text.test.ts"), join(TOOL_SRC, "ticket-mode", "board-route-hooks", "hook-repository-file-route.test.ts")]) {
    assert.match(readFileSync(file, "utf8"), /^(?:\/\*\*|[ \t]*\*)[ \t]*no-token\b/im, `the premise: ${file} declares in a block comment`);
    assert.deepEqual(deriveClosureRequirements(file).filter((hit) => hit.requirement === "token"), []);
  }
});

/**
 * A module that exports a pure function and imports the reader only for its entry-guarded `main()`.
 * @param extra source for further exports, appended after the pure function
 */
const calibrate = (extra = "") => 'import { readCorpus } from "./reader.mjs";\n'
  + "export function pure(rows) { return rows.length; }\n" + extra
  + "function main() { return readCorpus(); }\n"
  + "if (import.meta.url === `file://${process.argv[1]}`) main();\n";

const corpusHits = (entry: string) => deriveClosureRequirements(entry).filter((hit) => hit.requirement === "corpus");

test("#1636 ACCEPTANCE: a test importing only a pure function is NOT charged, though its module imports a corpus "
  + "reader that only an entry-guarded main() uses", () => {
  const directory = temporaryFixture({
    "reader.mjs": reader(),
    "calibrate.mjs": calibrate(),
    "entry.test.ts": 'import { pure } from "./calibrate.mjs";\nvoid pure([]);\n',
  });
  try {
    assert.deepEqual(deriveClosureRequirements(join(directory, "entry.test.ts")), [],
      "nothing the test runs reaches readCorpus: the import binds it, and only main() -- which an import never runs -- calls it");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertUsesReaderIsCharged(directory: string): void {
  const hits = corpusHits(join(directory, "entry.test.ts"));
  assert.equal(hits.length, 1, `expected the reached reader to be charged: ${JSON.stringify(hits)}`);
  assert.ok(hits[0].file.endsWith("reader.mjs"));
}

test("#1636 CONTROL: importing a function whose body calls the reader IS charged, through one more import", () => {
  const directory = temporaryFixture({
    "reader.mjs": reader(),
    "calibrate.mjs": calibrate("export function usesReader() { return readCorpus(); }\n"),
    "entry.test.ts": 'import { usesReader } from "./calibrate.mjs";\nvoid usesReader;\n',
  });
  try {
    assertUsesReaderIsCharged(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("#1636 CONTROL: a local helper that a reached body calls is followed too -- reachability never under-charges "
  + "a read two calls down", () => {
  const directory = temporaryFixture({
    "reader.mjs": reader(),
    "calibrate.mjs": calibrate("function helper() { return readCorpus(); }\nexport function viaHelper() { return helper(); }\n"),
    "entry.test.ts": 'import { viaHelper } from "./calibrate.mjs";\nvoid viaHelper;\n',
  });
  try {
    assert.equal(corpusHits(join(directory, "entry.test.ts")).length, 1, "viaHelper -> helper -> readCorpus reads the corpus");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("#1636 CONTROL: a module whose TOP LEVEL reaches the reader -- through a local function -- is charged on any "
  + "import, because an import runs the top level", () => {
  const directory = temporaryFixture({
    "reader.mjs": reader(),
    "calibrate.mjs": 'import { readCorpus } from "./reader.mjs";\nexport function pure(rows) { return rows; }\n'
      + "function warm() { return readCorpus(); }\nexport const WARM = warm();\n",
    "entry.test.ts": 'import { pure } from "./calibrate.mjs";\nvoid pure;\n',
  });
  try {
    assert.equal(corpusHits(join(directory, "entry.test.ts")).length, 1, "WARM = warm() runs at import and reaches readCorpus");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function importOrderFixture(order: string[]): string {
  const imports = { a: 'import { pure } from "./a.mjs";\n', b: 'import { usesReader } from "./b.mjs";\n' };
  return temporaryFixture({
    "reader.mjs": reader(),
    "a.mjs": calibrate(),
    "b.mjs": 'import { readCorpus } from "./reader.mjs";\nexport function usesReader() { return readCorpus(); }\n',
    "entry.test.ts": order.map((key) => imports[key as "a" | "b"]).join("") + "void pure;\nvoid usesReader;\n",
  });
}

test("#1636: a module reached by two imports keeps the UNION of what each reaches -- the order they are met in "
  + "cannot hide a read", () => {
  for (const order of [["a", "b"], ["b", "a"]]) {
    const directory = importOrderFixture(order);
    try {
      assert.equal(corpusHits(join(directory, "entry.test.ts")).length, 1, `imports met in order ${order.join(", ")}`);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});
