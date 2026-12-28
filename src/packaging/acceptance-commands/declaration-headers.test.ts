/**
 * What the closure walk finds: a `gh` spawn and its line, and the corpus reads a test's imports reach.
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { closureRequirementMessage, deriveClosureRequirements, SPAWNS_GH } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { BOARD_DOCUMENT, BOARD_STYLE_FIXTURE, reader, spawnLineOf, spell, startFixtureProject, syntheticBoardDocument, temporaryFixture } from "./acceptance-commands-fixture.ts";
import type { BoardEntryBody } from "./declaration-headers.types.ts";

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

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
