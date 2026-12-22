/**
 * Split out of `src/packaging/acceptance-commands.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: BOARD_DOCUMENT, BOARD_STYLE_FIXTURE, COMMAND_BODY, CORPUS_FILE, CORPUS_FN, DERIVED_FN, FIXTURE_PROJECT, FIXTURE_SCRIPTS, GLOB_RUNNER, HAND_RUN_GH, HAND_RUN_OUTPUT, HAND_RUN_REASON, HISTORY_CMD, HISTORY_FIXTURE, LAUNCH_DIRECTORY, MERGE_GUARD_TEST, MULTILINE_FENCE, NO_CAPABILITIES, NO_HISTORY, NO_TOKEN, ORG_POPULATION, PADDING_LINES, REAL_FILE, REAL_JOB_CAPABILITIES, RSTEST, SETTLE_SCRIPT, SKIP_FIXTURE, SPAWNS_GH_SCRIPT, TABLE, THIS_FILE, TOOL_SRC, TS_POPULATION, WITH_HISTORY, WITH_TOKEN, acceptanceBody, bareHandRunReport, besideRunningCommandReport, boardDocumentSpawnLine, boardFixtureFiles, calibrate, classifyAgainstScript, corpusHits, deriveDeclaredEntry, deriveWithHeaders, evidencedHandRunReport, fenced, fixtureProjectFiles, labFixtureFiles, reader, refusedFixture, reportCountingRuns, runCapturing, spawnLineOf, spell, syntheticBoardDocument, tempFixture, toolReachFixture, trackInGit, withBoardDocumentTree, withHandRunOutput, writeNoTokenConsumer, writeProject, writeSyntheticCacheWriter, writeSyntheticMixedModule.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifyCommand, acceptanceReport,
} from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  jobCapabilities, deriveClosureRequirements, closureRequirementMessage, SPAWNS_GH,
} from "../acceptance-commands/command-classes-and-declarations.ts";
import { sandboxGitEnv } from "../lib/git-sandbox.ts";
import { trackedTopLevelDirs } from "../region-paths.ts";

export /** #1604: these subtests read a11ign's own resource and corpus ban (the `RESOURCES` declaration in `.agent-org/project.json`), its tracked `packages/` tree and its `REAL_FILE` twin (docs/project-tree-dependency.md, row 1604). The fixture declares a different list and has no `packages/` tree, so they skip there and run wherever the tracked `packages/` tree is present. */
const SKIP_FIXTURE = trackedTopLevelDirs().includes("packages") ? false
  : "the fixture's project declaration names no fleet, lab or corpus ban and has no packages/ tree: these assert a11ign's own resource list and tracked paths";

export // THE PROJECT THE CLASSIFIER READS IS BUILT BELOW, NOT BORROWED (#3233). Every command here is classified against the cwd's
// `package.json`, its test files and its git index, and this file used to read a11ign's: which test declares `// requires:`, what
// `board:settle` runs, how many files `test:all` globs. Those are facts about a11ign's tree at whatever commit CI checked out, so
// the tool's merge queue went red for a change that touched none of them. The tool's behaviour is the subject; a project test that
// happens to ask the question today is not.
const THIS_FILE = fileURLToPath(import.meta.url);

export const TOOL_SRC = resolve(THIS_FILE, "..", "..");

export // Matches acceptance-commands.ts's own `fingerprint` -- concatenated so the resolver's name never
// appears contiguously in this file's own source.
const spell = (a: string, b: string) => a + b;

export /** Runs an acceptance body and captures the one command `run` is handed, as it reached `run`. */
function runCapturing(body: string) {
  let seen = "";
  const report = acceptanceReport(body, (cmd) => { seen = cmd; return 0; });
  return { report, seen };
}

export /** Composes a report for `body` with every command exiting `exitCode`, counting how many `run` was handed. */
function reportCountingRuns(body: string, exitCode: number) {
  let runs = 0;
  const report = acceptanceReport(body, () => { runs += 1; return exitCode; });
  return { report, runs };
}

export // A file known to exist, relative to the project root -- where every real invocation of this command runs
// from. The fixture project holds a stand-in at this path; the one test that must walk THIS file reads THIS_FILE.
const REAL_FILE = "packages/agent-org/src/packaging/acceptance-commands.test.ts";

export // The fixture `pre-push-resolve-toward-main.test.ts` stands for: a test that genuinely carries `// requires: history`
// after a long doc-comment header, so testing against it exercises the actual header mechanism (#510/#497).
const HISTORY_FIXTURE = "packages/lab/src/packaging/pre-push-resolve-toward-main.test.ts";

export const NO_HISTORY = { history: false, token: false, fleet: false };

export const WITH_HISTORY = { history: true, token: false, fleet: false };

export // #621's own worked example: reaches `gh` with NO `// requires:` header at all -- `resolveChromeBinary()`,
// imported from `packages/agent-org/src/board-document.ts`, is what actually shells out. The header-only mechanism
// (#510) cannot see this file; the closure-derived one is built specifically because it must.
//
// board-style.test.ts (the ORIGINAL worked example, via `collect()` in `packages/agent-org/src/board-data.ts`) retired
// 2026-09-10 in guard triage 4 of 6 (#906) -- this file has the identical shape (no header, reaches `gh`
// only through a local import) and survives that row. Values below re-derived directly from
// `deriveClosureRequirements`/`closureRequirementMessage` against this fixture, not carried over from the
// old one.
// A11-160 (step 8): `board-document.ts` no longer spawns `gh` (the code host does), so the module this fixture reaches is a
// stand-in the test writes (`syntheticBoardDocument`, below), and what is proved is the closure walk, not that file.
const BOARD_STYLE_FIXTURE = "packages/lab/src/packaging/board-document-chrome-resolver.test.ts";

export const NO_TOKEN = { history: true, token: false, fleet: true, corpus: true };

export const WITH_TOKEN = { history: true, token: true, fleet: true, corpus: true };

export /**
 * #1458: WHERE `board-document.ts` SPAWNS `gh`, BY SHAPE -- the first `SPAWNS_GH` line inside
 * `function publishToDraftRelease(`, provided it is also the file's first. The #621 tests below used to write
 * that line as a literal number, so any edit above the function failed all three, and #1345's builder had to
 * hold the file's line count to keep them true. `null` when the shape is not there, which fails the tests
 * rather than guessing a line.
 */
const BOARD_DOCUMENT = "packages/agent-org/src/board-document.ts";

export const boardDocumentSpawnLine = (): number => {
  const line = spawnLineOf(syntheticBoardDocument());
  assert.ok(line !== null, "board-document.ts's first gh spawn is no longer inside publishToDraftRelease -- "
    + "re-locate the #621 fixture rather than pin a line");
  return line;
};

export function spawnLineOf(source: string): number | null {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => /^function publishToDraftRelease\(/.test(line));
  if (start < 0) return null;
  const nextTop = lines.findIndex((line, i) => i > start && /^(?:export\s+)?(?:async\s+)?function\s/.test(line));
  const end = nextTop < 0 ? lines.length : nextTop;
  const inFunction = lines.findIndex((line, i) => i > start && i < end && SPAWNS_GH.test(line));
  const inFile = lines.findIndex((line) => SPAWNS_GH.test(line));
  return inFunction >= 0 && inFunction === inFile ? inFunction + 1 : null;
}

export /**
 * THE MODULE THE #621 AND #1458 CASES WALK TO, WRITTEN HERE (A11-160, step 8). It was the tool's own `board-document.ts`, copied into the fixture project, because that file spawned `gh` inside `publishToDraftRelease`. The
 * ticket moved every `gh` spawn out of core into the GitHub plugin (draft releases are the code host's `createDraftRelease`), so core's `board-document.ts` spawns no `gh` and cannot stand for a closure that reaches one.
 * What these cases prove is the WALK: that a test with no header which imports a function of a module that spawns `gh` is charged `token`, naming the hop and the line, and that the line is located by shape. That needs a
 * module of that shape, not that one, so it is written here: an exported `resolveChromeBinary` beside a `publishToDraftRelease` that is the file's first `gh` spawn, under a header of the length the real one had so the
 * line is not 1. `gh` is spelled through `spell()`, as everywhere in this file: it is itself walked.
 */
function syntheticBoardDocument(): string {
  return [
    "// A stand-in for a module of the board that renders an edition and publishes it as a draft release (the shape #621 and #1458 are about).",
    "// It is not the board's: it spawns what the board's module used to, so the walk has a closure that reaches `gh`.",
    "//",
    "// The summary, the document and the chrome it renders with.",
    "import { execFileSync } from \"node:child_process\";",
    "import { existsSync } from \"node:fs\";",
    "",
    "export function resolveChromeBinary(deps = {}) {",
    "  const exists = deps.exists ?? existsSync;",
    "  return [\"/usr/bin/chromium\", \"/usr/bin/google-chrome\"].find((candidate) => exists(candidate)) ?? null;",
    "}",
    "",
    "function renderPdfWithChrome(html, pdf) {",
    "  return execFileSync(resolveChromeBinary(), [\"--headless\", pdf, html]);",
    "}",
    "",
    "function publishToDraftRelease(pdf) {",
    `  const existing = execFileSync("${spell("g", "h")}", ["release", "view", "board-edition", "--json", "isDraft"]);`,
    `  return existing ? execFileSync("${spell("g", "h")}", ["release", "upload", "board-edition", pdf]) : renderPdfWithChrome("", pdf);`,
    "}",
    "",
    "function laterHelper() { return 1; }",
    "",
  ].join("\n");
}

export const SETTLE_SCRIPT = "packages/agent-org/src/settle-closed-rows.ts";

export const GLOB_RUNNER = "node packages/guards/src/assert-glob-not-empty.mjs";

export const FIXTURE_SCRIPTS: Record<string, string> = {
  lint: "eslint .",
  build: "tsc --noEmit",
  test: "pnpm run test:ts && pnpm run test:python",
  "test:ts": `${GLOB_RUNNER} "packages/{alpha,beta}/src/**/*.test.ts" --min=2 --run --runner=rstest`,
  "test:org": `${GLOB_RUNNER} "packages/{agent-org,lab,gamma}/src/**/*.test.ts" --min=2 --run --runner=rstest`,
  "test:all": `${GLOB_RUNNER} "packages/*/src/**/*.test.ts" --min=2 --run --runner=rstest`,
  "test:python": "if [ -x .venv/bin/pytest ]; then .venv/bin/pytest packages/*/tests -q; fi",
  "test:changed": "node scripts/test-changed.mjs",
  "board:settle": `node ${SETTLE_SCRIPT}`,
};

export // The populations the scripts above resolve to, by construction: `test` runs `test:ts`, `test:org` is the rest of the packages that
// hold tests, and the two together are `test:all`. Each file is here because a test below needs it to declare or derive something.
const TS_POPULATION = ["packages/alpha/src/needs-history.test.ts", "packages/alpha/src/reads-corpus.test.ts", "packages/beta/src/plain.test.ts"];

export const ORG_POPULATION = [REAL_FILE, "packages/gamma/src/needs-token.test.ts", "packages/lab/src/dataset-paths.test.ts", BOARD_STYLE_FIXTURE,
  HISTORY_FIXTURE, "packages/lab/src/packaging/lab-fetch-paths.test.ts"];

export /** What a project's tests and scripts are, as far as the classifier's readers can tell: headers, imports, spawns and globs. */
function fixtureProjectFiles(): Record<string, string> {
  return {
    "package.json": JSON.stringify({ scripts: FIXTURE_SCRIPTS }),
    [REAL_FILE]: "export {};\n",
    [HISTORY_FIXTURE]: ["/**", " * A RESOLUTION THAT KEPT ITS OWN SIDE PASSED EVERY CHECK -- a doc comment as long as the real ones, which put",
      " * the header below it, so a reader that looks only at the first lines of a file misses it.", " */",
      "// requires: history", "export {};", ""].join("\n"),
    "packages/alpha/src/needs-history.test.ts": "// requires: history\nexport {};\n",
    "packages/alpha/src/reads-corpus.test.ts": `import { CORPUS_DIR } from "../../lab/src/dataset-paths.mjs";\nexport const dir = CORPUS_DIR;\n`,
    "packages/beta/src/plain.test.ts": "export {};\n",
    "packages/gamma/src/needs-token.test.ts": "// requires: token\nexport {};\n",
    "packages/guards/src/assert-glob-not-empty.mjs": "export {};\n",
    "scripts/rstest/rstest.config.ts": "// requires: history\nexport default {};\n",
    ...labFixtureFiles(),
    ...boardFixtureFiles(),
  };
}

export /** The lab package: the corpus-root resolver, a module reaching it through an import, and two tests that name it in their own text. */
function labFixtureFiles(): Record<string, string> {
  return {
    "packages/lab/src/dataset-paths.mjs": [`import { join } from "node:path";`,
      `export function ${spell("runsRo", "ot")}() { return "runs"; }`,
      `export const CORPUS_DIR = join(${spell("runsRo", "ot()")}, "corpus");`, ""].join("\n"),
    "packages/lab/src/training/corpus-settled.mjs": `import { CORPUS_DIR } from "../dataset-paths.mjs";\nexport const settled = CORPUS_DIR;\n`,
    "packages/lab/src/dataset-paths.test.ts": `import { runsRoot } from "./dataset-paths.mjs";\nexport const root = ${spell("runsRo", "ot()")};\n`,
    "packages/lab/src/packaging/lab-fetch-paths.test.ts": `export const root = process.env.${spell("A11Y_RUNS_R", "OOT")};\n`,
  };
}

export /** The board: a script that spawns `gh`, and a test that reaches `resolveChromeBinary` in a stand-in for the board's document module that spawns `gh` (`syntheticBoardDocument`). */
function boardFixtureFiles(): Record<string, string> {
  return {
    [BOARD_DOCUMENT]: syntheticBoardDocument(),
    [SETTLE_SCRIPT]: `import { execFileSync } from "node:child_process";\nexecFileSync("${spell("g", "h")}", ["issue", "list"]);\n`,
    // The import line is spelled in two halves: this file is itself walked (the self-reference test below), and an import written whole
    // inside a string is a real edge to the scanner.
    [BOARD_STYLE_FIXTURE]: [`import { test } from "node:test";`,
      spell("import { resolveChromeBinary } fr", `om "../../../agent-org/src/board-document.ts";`),
      `test("finds a browser", () => { resolveChromeBinary(); });`, ""].join("\n"),
  };
}

export function writeProject(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

export /** The project is a git checkout, so the readers that ask the index (`git ls-files`) are answered by the fixture too. */
function trackInGit(root: string): void {
  for (const args of [["init", "-q"], ["add", "-A"]]) execFileSync("git", args, { cwd: root, env: sandboxGitEnv() });
}

export const FIXTURE_PROJECT = mkdtempSync(join(tmpdir(), "acceptance-project-"));

export const LAUNCH_DIRECTORY = process.cwd();

export const MULTILINE_FENCE = "## Acceptance\n\n```bash\nnode -e 'const a = 1;\nconsole.log(a);'\n```\n";

export const fenced = (...lines: string[]) => `## Acceptance\n\n\`\`\`bash\n${lines.join("\n")}\n\`\`\`\n`;

export // #2724: `board:settle` (`node packages/agent-org/src/settle-closed-rows.ts`) is the row's OWN worked
// example -- an operational npm script whose module spawns `gh` directly (`execFileSync("gh", ...)` at its
// own top level, not through a `.test.ts` entry), which nothing before this row's fix ever asked
// `classifyCommand` to walk. Using the real script rather than an invented fixture keeps this test honest
// about the actual defect: a temp-dir fixture cannot be named by a `package.json` script without touching
// `package.json` itself, and the real instance already exists.
const SPAWNS_GH_SCRIPT = "packages/agent-org/src/settle-closed-rows.ts";

export // #3063: the monorepo runs the tool through its `bin` (`atomaut <command>`, #3068/#3069), not `node <file>`. The
// bin spawns nothing itself, so a script resolved to it would be charged for nothing: `npm run board:settle` would
// read `runnable` against a job with no token. The command -> program mapping is the tool's command table
// (`src/commands.ts`, #3068, not built yet), so these cases hand the resolver a table of THE SHAPE IT READS.
const TABLE = { "board:settle": "settle-closed-rows.ts", "messaging:listen": "messaging/listen.ts",
  "escapes": "../package.json.mjs", "no-file": "notes.txt" };

export const COMMAND_BODY = "atomaut board:settle";

export /** Classify `command` from a directory whose `package.json` has the one script `board:settle` = `body`. */
function classifyAgainstScript(body: string, commands: Record<string, string> | null = TABLE,
  command = "npm run board:settle") {
  const project = mkdtempSync(join(tmpdir(), "command-script-"));
  const before = process.cwd();
  try {
    writeFileSync(join(project, "package.json"), JSON.stringify({ scripts: { "board:settle": body } }));
    process.chdir(project);
    return classifyCommand(command, { capabilities: NO_TOKEN, commands });
  } finally {
    process.chdir(before);
    rmSync(project, { recursive: true, force: true });
  }
}

export /** A project tree with `reader.mjs` asking the history question, installed as the tool AND sitting beside the entry; returns both entries. */
function toolReachFixture(dir: string, importLine: (relative: string, bare: string) => string): { viaTool: string; viaRelative: string } {
  const reader = `export const q = ["rev-parse", "${spell("--is-shallow-repo", "sitory")}"];\n`;
  mkdirSync(join(dir, "node_modules", "atomaut", "src"), { recursive: true });
  writeFileSync(join(dir, "node_modules", "atomaut", "src", "reader.mjs"), reader);
  writeFileSync(join(dir, "reader.mjs"), reader);
  const bare = "atomaut" + "/src/reader.mjs";
  const viaTool = join(dir, "via-tool.test.mjs");
  const viaRelative = join(dir, "via-relative.test.mjs");
  writeFileSync(viaTool, importLine("./reader.mjs", bare).replace("./reader.mjs", bare));
  writeFileSync(viaRelative, importLine("./reader.mjs", bare));
  return { viaTool, viaRelative };
}

export const REAL_JOB_CAPABILITIES = jobCapabilities("History: full");

export /**
 * A SYNTHETIC git-fixture-cache.mjs-SHAPED writer -- the general case #718 was the specific instance of: a
 * module that calls the corpus-root resolver only to choose a location it creates itself (a real
 * `mkdirSync`, at the declared subdirectory), declares that honestly, and never reads pre-existing
 * evidence there.
 */
function writeSyntheticCacheWriter(dir: string, subdir = "synthetic-cache"): string {
  const fixture = join(dir, "cache-writer.mjs");
  writeFileSync(fixture, [
    `// writes: runs/${subdir}`,
    "import { mkdirSync } from \"node:fs\";",
    "import { join } from \"node:path\";",
    `export function useCache() { mkdirSync(join(${spell("runsRo", "ot()")}, "${subdir}"), { recursive: true }); }`,
  ].join("\n"));
  return fixture;
}

export /** Writes the consumer entry the #827 cases derive from: a `// no-token: checkRelease` header, then the given import and call. */
function writeNoTokenConsumer(dir: string, importLine: string, callLine: string): string {
  const entry = join(dir, "consumer.test.mjs");
  writeFileSync(entry, ["// no-token: checkRelease", importLine, callLine].join("\n"));
  return entry;
}

export /**
 * A SYNTHETIC file this job refuses, for the three tests below. #1406: they named the real
 * `row-claim-live.test.ts`, which stopped needing a token when its calls became recorded -- and two of the three
 * went on passing with nothing refused, the fixture fragility the CONTROL above already names (#790/#878).
 */
function refusedFixture(): { path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-refused-"));
  const path = join(dir, "needs-token.test.ts");
  writeFileSync(path, "// requires: token\n");
  return { path, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export /**
 * #967: A MODULE'S TOP LEVEL IS WHAT AN IMPORT EXECUTES, and the closure walk could not tell that from a
 * function body.
 *
 * `dataset-paths.mjs` was charged `corpus` by ANY test that imported it — including one importing
 * `REPO_ROOT` and nothing else. **Three pull requests moved code into new corpus-free modules purely so
 * their acceptance test could run in CI** (#943, #955, #966), which is an import rule shaping the code.
 *
 * MEASURED BEFORE THE FIX, and the first measurement is why the row's own proposed fix was not enough:
 *
 *     constant-only import                       -> corpus @ dataset-paths.mjs:93   (the DEFINITION line)
 *     …after excluding definitions from the regex -> corpus @ dataset-paths.mjs:116  (a real call, in a body)
 *
 * The file calls `runsRoot()` five times — 116, 178, 188, 203, 246 — and every one is inside a function
 * body. Its top level is two constants. So the property needed is structural, not textual, and a pattern
 * cannot express it.
 *
 * THE ENTRY IS SCANNED WHOLE; AN IMPORTED MODULE ONLY AT ITS TOP LEVEL. Those are different questions: the
 * entry is the command about to run, and its `runsRoot()` call inside a `test(...)` callback IS executed by
 * the runner. An import executes only the top level.
 */
const tempFixture = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), "a11y-967-"));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
};

export /**
 * THE FIXTURE CANNOT NAME ITSELF, and the guards in this very file caught it doing so.
 *
 * A fixture module for these tests has to CONTAIN the identifier the scanner looks for. Written as a plain
 * literal, it lands in `acceptance-commands.test.ts`'s own text — and #621's self-reference tests classify
 * commands that name this file, so every one of them started deriving `corpus` from a string in a fixture
 * and refusing the command. Measured: five previously-passing tests went red, `actual: null` against a
 * command they expect to run.
 *
 * Concatenated, exactly as `fingerprint()` does for the token identifiers in `acceptance-commands.ts`
 * itself. The identifier exists at runtime and never in this file's source.
 */
const CORPUS_FN = `runsR${"oot"}`;

export /**
 * The same trick a second time, and it was needed a second time: `corpus-readers-are-guarded.test.ts`
 * scans every file for `datasetRoot(` among its CORPUS_ACCESSOR names, so a fixture spelling that one out
 * made THIS file a corpus-reading candidate the moment it was written.
 */
const DERIVED_FN = `dataset${"Root"}`;

export const HISTORY_CMD = "npx tsx --test packages/agent-org/src/packaging/acceptance-commands.test.ts";

export /** The tool's own test that reaches `gh` through `mergeReadiness`: absolute, because the fixture project is the cwd and the tool is not in it. */
const MERGE_GUARD_TEST = join(TOOL_SRC, "packaging", "merge-guard.test.ts");

export /** An entry declaring `// no-token: <name>` whose own code is `lines`, derived in a scratch directory. */
function deriveDeclaredEntry(name: string, lines: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    const entry = join(dir, "consumer.test.mjs");
    writeFileSync(entry, [`// no-token: ${name}`, "import { execFileSync, execSync, execFile, spawnSync, spawn } from \"node:child_process\";", ...lines].join("\n"));
    return deriveClosureRequirements(entry);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export /** How many lines the moved control inserts above `publishToDraftRelease`. */
const PADDING_LINES = 7;

export /** A temporary tree holding `board-document-chrome-resolver.test.ts` and a given `board-document.ts`. */
function withBoardDocumentTree<T>(boardDocument: string, body: (entry: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-1458-"));
  try {
    mkdirSync(join(dir, "scripts"), { recursive: true });
    // board-document.ts lives in @a11ign/agent-org now, so the sandbox needs that directory too --
    // BOARD_DOCUMENT below is written into it.
    mkdirSync(join(dir, "packages/agent-org/src"), { recursive: true });
    mkdirSync(join(dir, "packages/lab/src/packaging"), { recursive: true });
    writeFileSync(join(dir, BOARD_DOCUMENT), boardDocument);
    const entry = join(dir, BOARD_STYLE_FIXTURE);
    writeFileSync(entry, readFileSync(BOARD_STYLE_FIXTURE, "utf8"));
    return body(entry);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export /** An entry in a scratch directory whose first lines are `headers`, importing the mixed module's SAFE export. */
function deriveWithHeaders(headers: string[], extraCode: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-1465-"));
  try {
    writeSyntheticMixedModule(dir, "checkRelease");
    const entry = join(dir, "consumer.test.mjs");
    writeFileSync(entry, [...headers, "import { safeRender } from \"./mixed-module.mjs\";", "safeRender(1);", ...extraCode].join("\n"));
    const hits = deriveClosureRequirements(entry);
    return { hits, messages: hits.map(closureRequirementMessage) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export /**
 * A SYNTHETIC board-document.ts-SHAPED module: one file exporting a SAFE function (pure, no `gh`) beside
 * a RISKY one (spawns `gh`) -- the real shape #827 fixes. `riskyFnName` is a parameter, never a shared
 * default, so a mutation test below can be sure it is naming the SAME identifier it declares against.
 */
function writeSyntheticMixedModule(dir: string, riskyFnName: string): string {
  const fixture = join(dir, "mixed-module.mjs");
  writeFileSync(fixture, [
    "import { execFileSync } from \"node:child_process\";",
    "export function safeRender(x) { return String(x); }",
    `export function ${riskyFnName}() { execFileSync("${spell("g", "h")}", ["release", "view"]); }`,
  ].join("\n"));
  return fixture;
}

export /**
 * #1634's shape, SYNTHETIC. `calibrate.mjs` exports a pure function and imports a corpus reader that only its
 * entry-guarded `main()` uses -- as `packages/lab/scripts/calibrate-abstention.mjs` imports `realCorpusRoot` for
 * its own `main()` while `claim-excludes-recompute.test.ts` imports only `floorRows`. `extra` adds exports.
 */
const reader = () => `export function readCorpus() { return ${CORPUS_FN}(); }\n`;

export const calibrate = (extra = "") => 'import { readCorpus } from "./reader.mjs";\n'
  + "export function pure(rows) { return rows.length; }\n" + extra
  + "function main() { return readCorpus(); }\n"
  + "if (import.meta.url === `file://${process.argv[1]}`) main();\n";

export const corpusHits = (entry: string) => deriveClosureRequirements(entry).filter((hit) => hit.requirement === "corpus");

export // #2084's real Acceptance command, the live correct-row case this row's ruling turned on: a deliberate
// hand-run `gh` read of branch protection, named per the template's own rule for a command a runner
// cannot make. Copied from the row's body at 2026-09-23, with the `$ ` prompt removed -- as filed it
// carries the prompt, which classifies prose and is NOT what this row changes (see the `$ ` test below).
const HAND_RUN_GH = "gh api repos/a11ign/a11ign/branches/main/protection --jq "
  + "'if .required_pull_request_reviews.dismiss_stale_reviews == true then \"ok\" else error(\"no\") end'";

export const HAND_RUN_REASON = "whoever holds the admin credential; the acceptance job has none";

export // #2118: the pasted run. A `$ `-prefixed command line and what it printed -- the shape a human actually
// pastes, and deliberately NOT one this parser tries to understand: it is read as text under a heading,
// which is the whole content of the ruling this row made (see `handRunEvidence`'s own comment).
const HAND_RUN_OUTPUT = `\`\`\`\n$ ${HAND_RUN_GH}\n"ok"\n\`\`\``;

export /** The verdict for the declared hand-run, with no output pasted beneath it. */
function bareHandRunReport() {
  return acceptanceReport(acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON), () => 0);
}

export function acceptanceBody(command: string, declaration?: string): string {
  return `## Acceptance\n\n${declaration ? `Hand-run: ${declaration}\n\n` : ""}\`\`\`\n${command}\n\`\`\`\n`;
}

export /** The verdict for the declared hand-run, with the pasted run beneath it. */
function evidencedHandRunReport() {
  return acceptanceReport(withHandRunOutput(acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON)), () => 0);
}

export function withHandRunOutput(body: string, output: string = HAND_RUN_OUTPUT): string {
  return `${body}\n## Hand-run output\n\n${output}\n`;
}

export /** The verdict for a declared hand-run beside a command that really runs. */
function besideRunningCommandReport() {
  return acceptanceReport(`## Acceptance\n\nHand-run: ${HAND_RUN_REASON}\n\n\`\`\`\nnpx tsx --test ${REAL_FILE}\n${HAND_RUN_GH}\n\`\`\`\n`, () => 0);
}

export const NO_CAPABILITIES = { history: false, token: false, fleet: false, corpus: false };

export /** The fixture project's file that reaches the corpus and declares nothing: the shape the row's own probe used, and it exists, so `existsSync` holds. */
const CORPUS_FILE = "packages/alpha/src/reads-corpus.test.ts";

export const RSTEST = "npx rstest run --config scripts/rstest/rstest.config.ts";
