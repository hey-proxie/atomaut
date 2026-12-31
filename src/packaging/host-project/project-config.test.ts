/**
 * #2616 (child 3a of #69): THE ONE READER OF A PROJECT'S DECLARATION, `.agent-org/project.json` (ADR 0040, decisions 1 and 2).
 *
 * Three claims, each with its control in this file:
 *   1. a11ign's own declaration, read through the reader, gives EXACTLY today's values, so nothing moved -- and it is
 *      non-empty and holds the empty key exactly once (the control for every "nothing was wrong" reading below);
 *   2. a SECOND project (another owner, repository and board number) gives ITS values through the same reader, which is what
 *      "project-agnostic" means and the only thing that shows the reader is not a11ign's constants in a trench coat;
 *   3. each rule is REFUSED naming the field, and never answered with a11ign's values. Every refusal is a one-change mutation
 *      of a VALID base, so it is shown to fail for the named field and not an unrelated one, and the unmutated base is shown to
 *      pass (the positive control: a base that was itself invalid would make every refusal below true for the wrong reason).
 *
 * Claims 1 and the constants test (`project-config-constants.test.ts`) read a FIXTURE declaration, never the live one, which gains a repository
 * whenever the project does (a11ign#2990 landed between one pull request's green run and its queue run). The ratchet on the non-test files that
 * carry the repository's name is `project-config.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { thrownFields } from "../../lib/thrown.ts";
import {
  HOME_CHECKOUT, parseProjectDeclaration, PROJECT_DECLARATION_PATH, ProjectDeclarationRefusalError, readProjectDeclaration, SUPPORTED_SCHEMA,
} from "../../project/project-config.ts";
import { withEntriesAt, withFieldAt, withoutFieldAt } from "../fixtures/document-edits.ts";
import { A11IGN_LITERAL, filesCarryingTheLiteral, SECOND_PROJECT, withFixtureProject } from "./project-config.test.support.ts";
import type { ThrownByReader } from "./project-config.types.ts";

/** The valid declaration's text without the field at `path`: the ONE change that makes it invalid. */
const withoutField = (path: string) => JSON.stringify(withoutFieldAt(SECOND_PROJECT, path));

/** The valid declaration's text with `value` at `path`: the ONE change that makes it invalid. */
const withField = (path: string, value: unknown) => JSON.stringify(withFieldAt(SECOND_PROJECT, path, value));

/** The valid declaration's text with `entries` added to the list at `path`. */
const withEntries = (path: string, ...entries: unknown[]) => JSON.stringify(withEntriesAt(SECOND_PROJECT, path, ...entries));

/**
 * Asserts that `text` is refused, naming `field` in the refusal and in its message.
 * @param text the declaration text to read
 * @param field the field the refusal must name, and the message must repeat it
 */
function assertRefusedFor(text: string, field: string): void {
  const refusal = refusalOf(text);
  assert.equal(thrownFields(refusal).field, field, refusal.message);
  assert.ok(refusal.message.includes(`\`${field}\``), `the message must name the field: ${refusal.message}`);
}

/** Run `text` through the reader and return the refusal it must produce. */
function refusalOf(text: string): ProjectDeclarationRefusalError {
  const outcome = thrownByReader(text);
  if (outcome === null) return assert.fail("the declaration was ACCEPTED where a refusal was required");
  const { error } = outcome;
  assert.ok(error instanceof ProjectDeclarationRefusalError, `expected a ProjectDeclarationRefusalError, got ${String(error)}`);
  return error;
}

/** Run `text` through the reader: the error it throws, or null when it accepts the declaration. */
function thrownByReader(text: string): ThrownByReader | null {
  try {
    parseProjectDeclaration(text, "fixture/project.json");
    return null;
  } catch (error) {
    return { error };
  }
}

/** A declaration shaped like a11ign's (two code repositories, one tracker with a board) and owned by this file, so no other repository's change can move it. */
const A11IGN_SHAPED = {
  schema: 1,
  tracker: [{ key: "", repo: A11IGN_LITERAL, board: { owner: "a11ign", number: 1 } }],
  code: [{ key: "", repo: A11IGN_LITERAL }, { key: "agent-org", repo: "a11ign/agent-org" }],
};

testEach("the reader gives the declaration's values", [
  {
    name: "a declaration shaped like a11ign's, read through the reader, gives exactly its values",
    declaration: A11IGN_SHAPED,
    repo: A11IGN_LITERAL,
    boardOwner: "a11ign",
    boardNumber: 1,
    check: (declaration: ReturnType<typeof readProjectDeclaration>) => {
      assert.equal(declaration.schema, SUPPORTED_SCHEMA);
    },
  },
  {
    name: "a SECOND project resolves through the same reader to ITS values, and none of a11ign's",
    declaration: SECOND_PROJECT,
    repo: "acme-corp/widgets",
    boardOwner: "acme-corp",
    boardNumber: 7,
    check: (declaration: ReturnType<typeof readProjectDeclaration>) => {
      assert.ok(!JSON.stringify(declaration).includes("a11ign"), "the second project's answer must carry nothing of a11ign's");
    },
  },
], (testCase) => withFixtureProject(testCase.declaration, ({ directory }) => {
  const declaration = readProjectDeclaration(directory);
  assert.equal(declaration.repo, testCase.repo);
  assert.equal(declaration.boardOwner, testCase.boardOwner);
  assert.equal(declaration.boardNumber, testCase.boardNumber);
  assert.deepEqual(declaration.code, testCase.declaration.code);
  assert.deepEqual(declaration.tracker, testCase.declaration.tracker);
  testCase.check(declaration);
}));

test("POSITIVE CONTROL: a11ign's declaration is non-empty and holds the empty key exactly once in each list", () => {
  const declaration = readProjectDeclaration(HOME_CHECKOUT);
  for (const list of [declaration.tracker, declaration.code]) {
    assert.ok(list.length > 0, "an empty list would make every per-entry assertion below vacuously true");
    assert.equal(list.filter((entry) => entry.key === "").length, 1);
  }
  assert.ok(readFileSync(join(HOME_CHECKOUT, PROJECT_DECLARATION_PATH), "utf8").includes('"schema"'));
});

test("POSITIVE CONTROL: the unmutated base of every refusal below is ACCEPTED", () => {
  const declaration = parseProjectDeclaration(JSON.stringify(SECOND_PROJECT), "fixture/project.json");
  assert.equal(declaration.repo, "acme-corp/widgets");
});

test("a missing declaration is REFUSED naming the file, never answered with a11ign's values", () => {
  const directory = mkdtempSync(join(tmpdir(), "project-config-none-"));
  try {
    assert.throws(
      () => readProjectDeclaration(directory),
      (error: unknown) => {
        assert.ok(error instanceof ProjectDeclarationRefusalError);
        assert.equal(thrownFields(error).field, "(file)");
        assert.ok(error.message.includes(join(directory, PROJECT_DECLARATION_PATH)), error.message);
        assert.ok(!error.message.includes(A11IGN_LITERAL), error.message);
        return true;
      },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a declaration that is not JSON, or not an object, is REFUSED", () => {
  assertRefusedFor("{ not json", "(file)");
  assertRefusedFor("[]", "(file)");
});

test("a MISSING field is refused naming that field", () => {
  assertRefusedFor(withoutField("schema"), "schema");
  assertRefusedFor(withoutField("tracker"), "tracker");
  assertRefusedFor(withoutField("code"), "code");
  assertRefusedFor(withoutField("code[0].repo"), "code[0].repo");
  assertRefusedFor(withoutField("code[0].key"), "code[0].key");
  assertRefusedFor(withoutField("tracker[0].board"), "tracker[0].board");
  assertRefusedFor(withoutField("tracker[0].board.owner"), "tracker[0].board.owner");
  assertRefusedFor(withoutField("tracker[0].board.number"), "tracker[0].board.number");
});

test("a MISTYPED field is refused naming that field", () => {
  assertRefusedFor(withField("tracker", "acme-corp/widgets"), "tracker");
  assertRefusedFor(withField("code", []), "code");
  assertRefusedFor(withField("code[0]", "acme-corp/widgets"), "code[0]");
  assertRefusedFor(withField("code[0].repo", 7), "code[0].repo");
  assertRefusedFor(withField("code[0].repo", "no-slash"), "code[0].repo");
  assertRefusedFor(withField("tracker[0].board", "1"), "tracker[0].board");
  assertRefusedFor(withField("tracker[0].board.owner", ""), "tracker[0].board.owner");
  assertRefusedFor(withField("tracker[0].board.number", "7"), "tracker[0].board.number");
  assertRefusedFor(withField("tracker[0].board.number", 0), "tracker[0].board.number");
  assertRefusedFor(withField("tracker[0].board.number", 1.5), "tracker[0].board.number");
});

test("an unknown schema is REFUSED naming `schema`, including a string that looks like the supported one", () => {
  assertRefusedFor(withField("schema", 2), "schema");
  assertRefusedFor(withField("schema", "1"), "schema");
});

const twice = (list: "code" | "tracker") => withEntries(list, { ...SECOND_PROJECT[list][0], key: "x" }, { ...SECOND_PROJECT[list][0], key: "x" });

test("two entries with the same key are REFUSED naming the second, in either list", () => {
  assertRefusedFor(twice("code"), "code[2].key");
  assertRefusedFor(twice("tracker"), "tracker[2].key");
});

test("a key ending in -<digits> is REFUSED naming the key, and a digit elsewhere in it is not", () => {
  const withKey = (key: string) => withField("code[0].key", key);
  assertRefusedFor(withKey("agent-org-7"), "code[0].key");
  assertRefusedFor(withKey("-12"), "code[0].key");
  assertRefusedFor(withField("tracker[0].key", "layer-3"), "tracker[0].key");
  assert.equal(parseProjectDeclaration(withKey("agent-org2"), "fixture").code[0].key, "agent-org2");
  assert.equal(parseProjectDeclaration(withKey("v2-worker"), "fixture").code[0].key, "v2-worker");
  assertRefusedFor(withKey("Agent_Org"), "code[0].key");
});

test("the EMPTY key declared twice is REFUSED, and says it is the empty key", () => {
  const text = withEntries("code", { key: "", repo: "acme-corp/other" });
  assertRefusedFor(text, "code[1].key");
  assert.match(refusalOf(text).message, /EMPTY key is declared twice/);
  const ordinary = parseProjectDeclaration(withEntries("code", { key: "layer", repo: "acme-corp/layer" }), "fixture");
  assert.deepEqual(ordinary.code.map((entry) => entry.key), ["", "layer"]);
  assert.equal(ordinary.repo, "acme-corp/widgets", "the FIRST code repository is the project's own");
});

test("a refusal for one field is not a refusal for another (each mutation fires exactly its own rule)", () => {
  const fields = [
    withoutField("schema"),
    withField("code[0].repo", "no-slash"),
    withField("tracker[0].board.number", 0),
    withField("code[0].key", "k-1"),
  ].map((text) => thrownFields(refusalOf(text)).field);
  assert.deepEqual(fields, ["schema", "code[0].repo", "tracker[0].board.number", "code[0].key"]);
  assert.equal(new Set(fields).size, fields.length);
});

/**
 * A bare literal in one file and a row reference to it in another: the scan must count only the first.
 * @param directory the directory to write the two files into
 */
function writeCarrierFixtures(directory: string): void {
  writeFileSync(join(directory, "bare.ts"), `const home = "${A11IGN_LITERAL}";\n`);
  writeFileSync(join(directory, "reference.ts"), `// history: ${A11IGN_LITERAL}#1607\n`);
}

test("#1607 POSITIVE CONTROL: the carrier scan counts a bare literal and not a row reference", () => {
  const directory = mkdtempSync(join(tmpdir(), "carrier-scan-"));
  try {
    writeCarrierFixtures(directory);
    assert.deepEqual(filesCarryingTheLiteral(directory), ["bare.ts"]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
