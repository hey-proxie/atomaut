// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads test source text, and runs nothing but the check itself on strings this file holds
/**
 * A test never writes the real home's bin directory.
 * `writeGhWrapper` refuses a `gh` in the real bin directory while `ATOMAUT_UNDER_TEST` is set, the tripwire the rstest config sets.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { stripComments } from "@hey-proxie/toolchain/lib/source-text";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TOOL_ROOT = dirname(SRC);

/** The writers of the host's identity files, each of which takes its directories from the host it is given. */
const WRITERS = ["hostIdentityInstall", "rerenderGhWrapper", "tickRerenderGhWrapper", "writeGhWrapper", "ownedIdentityFiles", "hostUnitsInstall", "startupGhWrapper"];
/** Something that makes a temporary directory a fixture can live in. */
const MAKES_A_FIXTURE = /\btemporaryDirectory(?:ForFile)?\s*\(|\bmkdtemp(?:Sync)?\s*\(|\bscratch\s*\(/;

/**
 * The calls in one test file's code that take no fixture: an identity writer called with no arguments, or with arguments in a file that makes no temporary
 * directory, and a spawn of `host-units.ts` in a file that never names `ATOMAUT_HOST`. Returns the offending calls, named, so a failure says where.
 * A child inherits the environment, which is the machine's, so a spawn must name its host file. It reads source text, so a call it cannot see, such as one through the gate, which spawns `host-units.ts` with the environment it was given, is left to the tripwire.
 * @param source the text of one test file
 */
export function unfixturedWriters(source: string): string[] {
  const code = stripComments(source);
  return [...writerCallsWithoutFixture(code), ...spawnsWithoutHostFile(code)];
}

/**
 * The identity writers called with no arguments, or with arguments in a file that makes no temporary directory.
 * @param code the source text, with comments removed
 */
function writerCallsWithoutFixture(code: string): string[] {
  const isFixtures = MAKES_A_FIXTURE.test(code);
  return WRITERS.flatMap((name) => code.matchAll(new RegExp(String.raw`(?<![\w.])${name}\(`, "g"))
    .map((match) => argumentsOf(code, (match.index ?? 0) + name.length)?.trim())
    .filter((given) => given !== undefined)
    .filter((given) => given === "" || !isFixtures)
    .map((given) => `${name}(${given.slice(0, 40)}${given.length > 40 ? "…" : ""})`).toArray());
}

/**
 * The spawns of `host-units.ts` in a file that never names `ATOMAUT_HOST`.
 * @param code the source text, with comments removed
 */
function spawnsWithoutHostFile(code: string): string[] {
  if (/ATOMAUT_HOST|host-units-project\.ts/.test(code)) return [];
  return code.matchAll(/(?<![\w.])(?:spawnSync|execFileSync|spawn|execFile|fork)\(/g)
    .filter((match) => /host-units\.ts|HOST_UNITS/.test(argumentsOf(code, (match.index ?? 0) + match[0].length - 1) ?? ""))
    .map(() => "a spawn of host-units.ts that names no ATOMAUT_HOST, so the child reads the machine's host file").toArray();
}

/**
 * The text of the call whose opening parenthesis is at `open`, or `null` when it is not closed. Strings are read past, roughly, which is enough for call arguments.
 * @param code the source text, with comments removed
 * @param open the index of the call's opening parenthesis
 */
function argumentsOf(code: string, open: number): string | null {
  let depth = 0;
  for (let index = open; index < code.length; index++) {
    if (code[index] === "(") depth++;
    if (code[index] === ")" && (depth -= 1) === 0) return code.slice(open + 1, index);
  }
  return null;
}

/**
 * Every test file under `src`, as a path relative to the tool's root.
 * @param directory the directory to walk, `src` by default
 */
function testFiles(directory: string = SRC): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return testFiles(path);
    return /\.test\.(?:ts|mjs)$/.test(entry) ? [relative(TOOL_ROOT, path)] : [];
  });
}

test("A11-84: every test that calls an identity writer, or spawns host-units.ts, passes it a fixture and not the machine's directories", () => {
  const offenders = testFiles()
    .filter((path) => !path.endsWith("tests-never-write-the-real-bin-directory.test.ts"))
    .map((path) => [path, unfixturedWriters(readFileSync(join(TOOL_ROOT, path), "utf8"))] as const)
    .filter(([, found]) => found.length > 0);
  assert.deepEqual(offenders, [], "a test that writes the host's identity files must take its directories from a fixture: see the rule at the top of this file");
});

test("A11-84 POSITIVE CONTROL: a fixture that calls the writer with no directories, and one that spawns host-units with the machine's host file, are both flagged", () => {
  const bare = "import { tickRerenderGhWrapper } from \"../host-units.ts\";\ntest(\"x\", () => { tickRerenderGhWrapper(); });\n";
  assert.deepEqual(unfixturedWriters(bare), ["tickRerenderGhWrapper()"], "a bare call takes the real bin directory");
  const spawned = "import { spawnSync } from \"node:child_process\";\nspawnSync(process.execPath, [\"src/host-units.ts\", \"--json\"]);\n";
  assert.deepEqual(unfixturedWriters(spawned), ["a spawn of host-units.ts that names no ATOMAUT_HOST, so the child reads the machine's host file"]);
});

test("A11-84 CONTROL: a test that passes its own host and makes a fixture directory is not flagged, and a comment that names a writer is not a call", () => {
  const fixture = "import { hostIdentityInstall } from \"../host-units.ts\";\nimport { temporaryDirectory } from \"../lib/temporary-fixture.ts\";\n"
    + "test(\"x\", () => { const root = temporaryDirectory(\"x-\"); hostIdentityInstall({ host: h, scriptDir: join(root, \"bin\"), out: () => {} }); });\n";
  assert.deepEqual(unfixturedWriters(fixture), []);
  const commented = "// tickRerenderGhWrapper() takes the real bin directory, which a test must not do\ntest(\"x\", () => {});\n";
  assert.deepEqual(unfixturedWriters(commented), []);
  const pointed = "import { spawnSync } from \"node:child_process\";\nspawnSync(process.execPath, [\"src/host-units.ts\", \"--json\"], { env: { ...process.env, ATOMAUT_HOST: h } });\n";
  assert.deepEqual(unfixturedWriters(pointed), [], "a spawn that names its host file is the fixture's");
});

test("A11-84: the tests in this tree hold the rule now, so the guard is a reading of today's files and not a list kept by hand", () => {
  assert.ok(testFiles().length > 300, `the walk found ${testFiles().length} test files`);
});
