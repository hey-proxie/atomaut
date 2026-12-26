// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads source text, and runs test files under `node --test` against a temp directory of its own; nothing here reaches `gh`, `herdr` or `git`
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { stripComments } from "@hey-proxie/toolchain/lib/source-text";
import { compareCodeUnits } from "./lib/code-unit-order.ts";
import type { FixtureRun } from "./temporary-fixtures-are-removed.types.ts";

const SRC = dirname(fileURLToPath(import.meta.url));
const TOOL_ROOT = dirname(SRC);

/** The guard's own file: it holds `mkdtempSync` in fixture strings, and it is excluded in code so the decision sits where a reader meets it. */
const SELF = "src/temporary-fixtures-are-removed.test.ts";

/** Non-test modules that make a fixture directory for a test, and so are held to the same rule. */
const SUPPORT_FILES = [
  "src/lib/temporary-fixture.ts",
  "src/packaging/host-units-project.ts",
];

const MAKES_A_DIRECTORY = /\bmkdtemp(?:Sync)?\b|\bmktemp\s+-d\b/;
const REMOVAL_CALL = /\b(?:rmSync|rmdirSync|rmdir|removeSync|rimraf|rm)\s*\(/;
/** A teardown's opening: the region that follows is the hook's callback, or the `finally` block. */
const TEARDOWN_OPEN = /\b(?:afterEach|afterAll|after)\s*\(|\.after\s*\(|\bfinally\s*\{/g;
const NAMED_FUNCTION = /\bfunction\s+(\w+)\s*\(|\b(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|\w+\s*=>)|\b(\w+)\s*:\s*(?:async\s*)?\([^)]*\)\s*=>/g;

/**
 * Why this file's temporary directories are not reliably removed, or undefined when it makes none or does remove them.
 * A removal named only in a comment does not count, since the text is stripped first. A removal at the end of a test body does not count either, because a failed assertion skips it and the directory outlives the run that needs diagnosing. process.on("exit") does not count, since it is the process's and a killed worker never reaches it.
 * The file is the unit, so one file that removes one of its two directories counts as cleaning: a floor.
 * @param source the file's source text
 */
function unremovedReason(source: string): string | undefined {
  const code = stripComments(source);
  if (!MAKES_A_DIRECTORY.test(code)) return undefined;
  const removing = removingFunctions(code);
  if (teardownRegions(code).some((region) => doesRemove(region, removing))) return undefined;
  return "makes a temporary directory and holds no removal reachable from an after/afterEach/afterAll/.after/finally";
}

function teardownRegions(code: string): string[] {
  const regions: string[] = [];
  for (const match of code.matchAll(TEARDOWN_OPEN)) {
    const region = teardownRegionAt(code, match.index + match[0].length - 1);
    if (region !== undefined) regions.push(region);
  }
  return regions;
}

function teardownRegionAt(code: string, open: number): string | undefined {
  const end = closeOf(code, open);
  return end === undefined ? undefined : code.slice(open, end);
}

/**
 * The index just past the bracket that closes the one at `open`, reading past string and template literals. Undefined when unbalanced.
 * @param code the file's source, with its comments stripped
 * @param open the index of the opening bracket
 */
function closeOf(code: string, open: number): number | undefined {
  const closer: Record<string, string> = { "(": ")", "{": "}" };
  const opener = code[open];
  let depth = 0;
  for (let position = open; position < code.length; position++) {
    const ch = code[position];
    if (["\"", "'", "`"].includes(ch)) {
      position = endOfLiteral(code, position);
    } else if (ch === opener) {
      depth++;
    } else if (ch === closer[opener] && --depth === 0) {
      return position + 1;
    }
  }
  return undefined;
}

function endOfLiteral(code: string, start: number): number {
  const quote = code[start];
  for (let position = start + 1; position < code.length; position++) {
    if (code[position] === "\\") position++;
    else if (code[position] === quote) return position;
  }
  return code.length;
}

function doesRemove(text: string, removingNames: Set<string>): boolean {
  if (REMOVAL_CALL.test(text)) return true;
  return [...removingNames].some((name) => new RegExp(String.raw`\b${name}\s*\(`).test(text));
}

/**
 * The functions of this file that remove something, directly or by calling one that does, to a fixed point.
 * @param code the file's source, with its comments stripped
 */
function removingFunctions(code: string): Set<string> {
  const bodies = new Map<string, string>();
  for (const match of code.matchAll(NAMED_FUNCTION)) bodies.set(match[1] ?? match[2] ?? match[3], bodyOf(code, match.index + match[0].length, match[0]));
  const removing = new Set<string>();
  let hasGrown = true;
  while (hasGrown) {
    hasGrown = addRemovingBodies(bodies, removing);
  }
  return removing;
}

/**
 * Adds to `removing` every function whose body removes something, given the names already in it.
 * @param bodies each function's name and body
 * @param removing the names of the functions that remove something so far, grown in place
 * @returns whether this pass added a name
 */
function addRemovingBodies(bodies: Map<string, string>, removing: Set<string>): boolean {
  let hasGrown = false;
  for (const [name, body] of bodies) {
    hasGrown = addAsRemover(name, body, removing) || hasGrown;
  }
  return hasGrown;
}

/**
 * Adds one function to `removing` when its body removes something and it is not there yet.
 * @param name the function's name
 * @param body the function's body
 * @param removing the names of the functions that remove something, grown in place
 * @returns whether the name was added
 */
function addAsRemover(name: string, body: string, removing: Set<string>): boolean {
  if (removing.has(name) || !doesRemove(body, removing)) return false;
  removing.add(name);
  return true;
}

/**
 * The text a named function stands for, read from just after its match: braces after any parameter list, or for an arrow the rest of its line.
 * @param code the file's source, with its comments stripped
 * @param from the index just after the match
 * @param matched the matched declaration text
 */
function bodyOf(code: string, from: number, matched: string): string {
  const rest = code.slice(from);
  const isArrow = matched.endsWith("=>");
  const start = rest.search(isArrow ? /\S/ : /\{/);
  if (start === -1) return "";
  if (rest[start] !== "{") return rest.slice(start).split("\n", 1)[0];
  const end = closeOf(code, from + start);
  return end === undefined ? "" : code.slice(from + start, end);
}

const isTest = (path: string) => /\.test\.(?:ts|mjs)$/.test(path);

/**
 * Every test file under src, plus the support files. The tool's own modules are not read: carry-branch.ts removes
 * through git worktree remove, and reconstitution-drill.ts leaves its clone for the operator on purpose.
 */
function sourceFiles(): string[] {
  const tests = readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((path) => isTest(path) && !path.split("/").includes("node_modules"))
    .map((path) => `src/${path}`);
  return [...tests, ...SUPPORT_FILES].filter((path) => path !== SELF);
}

const read = (path: string) => readFileSync(join(TOOL_ROOT, path), "utf8");

const LEAKS = `import { mkdtempSync } from "node:fs";\nconst dir = () => mkdtempSync(join(tmpdir(), "x-"));\ntest("a", () => { dir(); });\n`;

test("POSITIVE CONTROL: a file with mkdtempSync and no removal is reported", () => {
  assert.match(unremovedReason(LEAKS) ?? "", /no removal reachable/);
});

test("the same file with a removal in an afterEach, a t.after, an after or a finally is not reported", () => {
  const remedies = [
    `${LEAKS}\nafterEach(() => { rmSync(made, { recursive: true }); });\n`,
    `${LEAKS}\ntest("b", (t) => { t.after(() => rmSync(made, { recursive: true })); });\n`,
    `${LEAKS}\nafter(() => rmSync(made, { recursive: true }));\n`,
    `${LEAKS}\ntest("b", () => { try { dir(); } finally { rmSync(made, { recursive: true }); } });\n`,
    `${LEAKS}\nfunction cleanup() { for (const d of dirs) rmSync(d); }\nfunction teardown() { cleanup(); }\nafterEach(() => teardown());\n`,
    `${LEAKS}\nafterEach(async () => { await rm(made, { recursive: true }); });\n`,
  ];
  for (const source of remedies) assert.equal(unremovedReason(source), undefined, source);
});

test("a removal NAMED in a comment, at the end of a test body, or on process exit does not count", () => {
  const notRemedies = [
    `${LEAKS}\n// afterEach(() => rmSync(made))\n/* after(() => rmSync(made)) */\n`,
    `${LEAKS}\ntest("b", () => { dir(); rmSync(made, { recursive: true }); });\n`,
    `${LEAKS}\nprocess.on("exit", () => rmSync(made, { recursive: true }));\n`,
  ];
  for (const source of notRemedies) assert.match(unremovedReason(source) ?? "", /no removal reachable/, source);
});

test("a shell `mktemp -d` is a directory too, and a file that makes none is out of the population", () => {
  assert.match(unremovedReason("const script = 'd=$(mktemp -d); echo $d';") ?? "", /no removal reachable/);
  assert.equal(unremovedReason("const x = 1; test('a', () => {});"), undefined);
});

test("a file that takes its directory from the shared helper no longer calls mkdtemp, so it is out of the population", () => {
  assert.equal(unremovedReason(`import { temporaryDirectory } from "./lib/temporary-fixture.ts";\ntest("a", () => { temporaryDirectory("x-"); });\n`), undefined);
});

test("POPULATION CONTROL: the walk reads many test files, the support files, and the ones that make a directory", () => {
  const files = sourceFiles();
  const makers = files.filter((path) => MAKES_A_DIRECTORY.test(stripComments(read(path))));
  assert.ok(files.length > 300, `read ${files.length} files`);
  assert.ok(makers.length > 100, `${makers.length} of them make a directory`);
  for (const path of SUPPORT_FILES) assert.ok(files.includes(path) && read(path).length > 0, path);
});

test("every test and support file that makes a temporary directory removes it from a teardown", () => {
  const offenders = sourceFiles()
    .map((path) => {
      const reason = unremovedReason(read(path));
      return reason === undefined ? undefined : `${path}: ${reason}`;
    })
    .filter((offender) => offender !== undefined);
  assert.deepEqual(offenders, [], `use lib/temporary-fixture.ts's temporaryDirectory, or register the removal with the runner's own teardown:\n${offenders.join("\n")}`);
});

/** tsx's own transform cache (`--import tsx` makes `tsx-<uid>` under `TMPDIR`): one directory per user, reused by every run, and not a test's. */
const TSX_CACHE = /^tsx-\d+$/;

/**
 * What a run left in `dir`: the names, sorted, so a failure says which prefix leaked.
 * @param directory the directory the run was given
 */
const leftIn = (directory: string) => readdirSync(directory).filter((name) => !TSX_CACHE.test(name)).toSorted(compareCodeUnits);

/**
 * Runs node with the given arguments under a temporary directory of its own, and reports what the run left in it.
 * A directory of its own gives the same reading as listing /tmp before and after, without another session's suite writing into the count.
 * @param arguments_ the node arguments
 * @returns what was left, the exit status and the output
 */
function runUnderOwnTemporary(arguments_: string[]): FixtureRun {
  const own = mkdtempSync(join(tmpdir(), "tmp-fixtures-live-"));
  const scratch = mkdtempSync(join(tmpdir(), "tmp-fixtures-host-"));
  try {
    const run = spawnSync(process.execPath, arguments_, { cwd: TOOL_ROOT, env: environmentWithHost(scratch, own), encoding: "utf8" });
    return { left: leftIn(own), status: run.status, output: `${run.stdout}${run.stderr}` };
  } finally {
    rmSync(own, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * The environment the fixed files run in. They refuse at import when ATOMAUT_HOST names no project, so a checkout that exports none would fail the live reading without a leak.
 * @param scratch the directory a fixture project may be written into
 * @param own the directory that TMPDIR is pointed at
 */
function environmentWithHost(scratch: string, own: string): NodeJS.ProcessEnv {
  const environment = { ...process.env, TMPDIR: own };
  if (process.env.ATOMAUT_HOST) return environment;
  const project = join(scratch, "project");
  cpSync(join(SRC, "packaging/fixtures/org-health/project"), project, { recursive: true });
  const hostFile = join(scratch, "host.json");
  writeFileSync(hostFile, JSON.stringify({ schema: 1, home: scratch, binDir: join(scratch, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: project }],
    gh: { workers: join(scratch, "workers"), leads: join(scratch, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
  return { ...environment, ATOMAUT_HOST: hostFile };
}

/** The files this row fixed. Each is run for real, so a regression to a bare `mkdtempSync` shows as a name. */
const FIXED_FILES = [
  "src/packaging/pr-open/pr-open-requires-verify-stamp.test.ts",
  "src/packaging/closes-declaration/closes-mismatch-check.test.ts",
  "src/packaging/review-verdict/review-attribution.e2e.test.ts",
  "src/packaging/trace/trace-weekly-post.e2e.test.ts",
  "src/trace/ingest/ingest-state.test.ts",
  "src/packaging/prune-temporary/prune-temporary.test.ts",
  "src/packaging/host-units.test.ts",
];

test("LIVE POSITIVE CONTROL: a script that makes a directory and never removes it leaves one, and the reading says so", () => {
  const { left } = runUnderOwnTemporary(["-e", 'require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "leaky-"))']);
  assert.equal(left.length, 1);
  assert.match(left[0], /^leaky-/);
});

test("LIVE: running the files this row fixed leaves no entry in the temp directory they were given", { timeout: 600_000 }, () => {
  for (const file of FIXED_FILES) assert.ok(relative(TOOL_ROOT, join(TOOL_ROOT, file)) === file, file);
  const { left, status, output } = runUnderOwnTemporary(["--test", ...FIXED_FILES]);
  assert.equal(status, 0, `the fixed files did not pass under node --test, so what they left is not a reading:\n${output.slice(-2000)}`);
  assert.deepEqual(left, []);
});
