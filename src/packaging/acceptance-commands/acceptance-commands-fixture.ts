/**
 * Shared setup for the acceptance-commands tests: a fixture project the classifier reads in place, and the trees its closure readers walk.
 */
import { before } from "node:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { SPAWNS_GH } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { Said, StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { FixtureProject } from "./acceptance-commands-fixture.types.ts";

/** #1604: these subtests read a11ign's own resource and corpus ban (the `RESOURCES` declaration in `.agent-org/project.json`), its tracked `packages/` tree and its `REAL_FILE` twin (docs/project-tree-dependency.md, row 1604). The fixture declares a different list and has no `packages/` tree, so they skip there and run wherever the tracked `packages/` tree is present. */
export const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture's project declaration names no fleet, lab or corpus ban and has no packages/ tree: these assert a11ign's own resource list and tracked paths";

/**
 * Joins two halves so the resolver's name never appears whole in this file, where acceptance-commands.ts's own fingerprint would match it.
 * @param a the first half of the name
 * @param b the second half of the name
 */
export const spell = (a: string, b: string) => a + b;

/** A file known to exist, relative to the project root, which is where every real invocation of the command runs from. The fixture project holds a stand-in at this path. */
export const REAL_FILE = "packages/agent-org/src/packaging/acceptance-commands.test.ts";

/** The text of a file that asks about its checkout's history, which a job with a shallow checkout refuses to run. */
export const ASKS_HISTORY = `export const query = ["rev-parse", "${spell("--is-shallow-repo", "sitory")}"];\n`;

/** A test that asks about the checkout's history, below a long doc comment. */
export const HISTORY_FIXTURE = "packages/lab/src/packaging/pre-push-resolve-toward-main.test.ts";

/**
 * A test that reaches `gh` through a local import, which only the closure walk can see.
 * The module it reaches is a stand-in the test writes (`syntheticBoardDocument`), so what is proved is the walk, not that file.
 */
export const BOARD_STYLE_FIXTURE = "packages/lab/src/packaging/board-document-chrome-resolver.test.ts";

export const WITH_TOKEN = { history: true, token: true, fleet: true, corpus: true };

/**
 * #1458: WHERE `board-document.ts` SPAWNS `gh`, BY SHAPE -- the first `SPAWNS_GH` line inside
 * `function publishToDraftRelease(`, provided it is also the file's first. The #621 tests below used to write
 * that line as a literal number, so any edit above the function failed all three, and #1345's builder had to
 * hold the file's line count to keep them true. `null` when the shape is not there, which fails the tests
 * rather than guessing a line.
 */
export const BOARD_DOCUMENT = "packages/agent-org/src/board/board-document.ts";

export const AUDIT_SCRIPT = "packages/agent-org/src/queue/ready-label-audit.ts";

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
  "ready:audit": `node ${AUDIT_SCRIPT}`,
};

/**
 * Writes each file into a new temporary directory and returns that directory's path.
 * @param files the file names and their contents, keyed by name
 */
export const temporaryFixture = (files: Record<string, string>): string => {
  const directory = mkdtempSync(join(tmpdir(), "a11y-967-"));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(directory, name), body);
  return directory;
};

/**
 * The corpus reader's name, spelled by concatenation. A literal would land in this file's own text, and the
 * self-reference tests would then classify every command that names this file as reading the corpus.
 */
export const CORPUS_FN = spell("runsR", "oot");

/** The corpus reader that `calibrate` imports, and only its entry-guarded `main()` calls. */
export const reader = () => `export function readCorpus() { return ${CORPUS_FN}(); }\n`;

export const NO_CAPABILITIES = { history: false, token: false, fleet: false, corpus: false };

export const FENCE = "```";

/**
 * Every command is classified against the cwd's `package.json`, test files and git index, so the project is built here rather than borrowed from a11ign's tree, whose scripts and tests change under it.
 * The tool's behaviour is the subject, not a project test that happens to ask the question today.
 */
const LAUNCH_DIRECTORY = process.cwd();

export function startFixtureProject(): FixtureProject {
  const made = mkdtempSync(join(tmpdir(), "acceptance-project-"));
  const directory = realpathSync(made);
  writeProject(directory, fixtureProjectFiles());
  const gitStarts = standInForFile(fixtureGit(directory));
  before(() => { process.chdir(directory); });
  const restore = () => {
    removeFixtureProject(LAUNCH_DIRECTORY, directory);
    gitStarts();
  };
  return { dir: directory, restore };
}

/**
 * What git answers about the fixture project, a checkout of its own whose index holds every file of it. The classifier's readers ask these two questions;
 * `acceptance-commands-fixture.e2e.test.ts` puts the same two to the real git.
 * @param root the fixture project's directory
 */
export function fixtureGit(root: string): StandIn {
  return (asked) => {
    if (asked.file !== "git") return undefined;
    if (asked.args[0] === "ls-files") return { stdout: `${Object.keys(fixtureProjectFiles()).toSorted(compareCodeUnits).join("\n")}\n` };
    if (asked.args[0] === "rev-parse") return fixtureDirectories(root, asked.cwd);
    return undefined;
  };
}

function fixtureDirectories(root: string, cwd: string): Said {
  if (cwd !== root && !cwd.startsWith(`${root}${sep}`)) return { status: 128, stderr: "fatal: not a git repository\n" };
  return { stdout: `${root}\n${join(root, ".git")}\n` };
}

export function writeProject(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** What a project's tests and scripts are, as far as the classifier's readers can tell: headers, imports, spawns and globs. */
export function fixtureProjectFiles(): Record<string, string> {
  return {
    ...scriptAndHistoryFixtureFiles(),
    ...testTreeFixtureFiles(),
    ...labFixtureFiles(),
    ...boardFixtureFiles(),
  };
}

function scriptAndHistoryFixtureFiles(): Record<string, string> {
  return {
    "package.json": JSON.stringify({ scripts: FIXTURE_SCRIPTS }),
    [REAL_FILE]: "export {};\n",
    [HISTORY_FIXTURE]: ["/**", " * A RESOLUTION THAT KEPT ITS OWN SIDE PASSED EVERY CHECK -- a doc comment as long as the real ones, which put",
      " * the question below it, so a reader that looks only at the first lines of a file misses it.", " */", ASKS_HISTORY].join("\n"),
  };
}

function testTreeFixtureFiles(): Record<string, string> {
  return {
    "packages/alpha/src/needs-history.test.ts": ASKS_HISTORY,
    "packages/alpha/src/reads-corpus.test.ts": `import { CORPUS_DIR } from "../../lab/src/dataset-paths.mjs";\nexport const dir = CORPUS_DIR;\n`,
    "packages/beta/src/plain.test.ts": "export {};\n",
    "packages/gamma/src/asks-history.test.ts": ASKS_HISTORY,
    "packages/guards/src/assert-glob-not-empty.mjs": "export {};\n",
    "scripts/rstest/rstest.config.ts": "export default {};\n",
  };
}

/** The lab package: the corpus-root resolver, a module reaching it through an import, and two tests that name it in their own text. */
export function labFixtureFiles(): Record<string, string> {
  return {
    "packages/lab/src/dataset-paths.mjs": [`import { join } from "node:path";`,
      `export function ${spell("runsRo", "ot")}() { return "runs"; }`,
      `export const CORPUS_DIR = join(${spell("runsRo", "ot()")}, "corpus");`, ""].join("\n"),
    "packages/lab/src/training/corpus-settled.mjs": `import { CORPUS_DIR } from "../dataset-paths.mjs";\nexport const settled = CORPUS_DIR;\n`,
    "packages/lab/src/dataset-paths.test.ts": `import { runsRoot } from "./dataset-paths.mjs";\nexport const root = ${spell("runsRo", "ot()")};\n`,
    "packages/lab/src/packaging/lab-fetch-paths.test.ts": `export const root = process.env.${spell("A11Y_RUNS_R", "OOT")};\n`,
  };
}

/**
 * The board: a script that spawns `gh`, and a test that reaches `resolveChromeBinary` in a stand-in for the board's document module that spawns `gh` (`syntheticBoardDocument`).
 * The test's import is spelled in two halves, because an import written whole inside a string is a real edge to the scanner.
 */
export function boardFixtureFiles(): Record<string, string> {
  return {
    [BOARD_DOCUMENT]: syntheticBoardDocument(),
    [AUDIT_SCRIPT]: `import { execFileSync } from "node:child_process";\nexecFileSync("${spell("g", "h")}", ["issue", "list"]);\n`,
    [BOARD_STYLE_FIXTURE]: [`import { test } from "node:test";`,
      spell("import { resolveChromeBinary } fr", `om "../../../agent-org/src/board/board-document.ts";`),
      `test("finds a browser", () => { resolveChromeBinary(); });`, ""].join("\n"),
  };
}

/**
 * THE MODULE THE #621 AND #1458 CASES WALK TO, WRITTEN HERE (A11-160, step 8). It was the tool's own `board-document.ts`, copied into the fixture project, because that file spawned `gh` inside `publishToDraftRelease`. The
 * ticket moved every `gh` spawn out of core into the GitHub plugin (draft releases are the code host's `createDraftRelease`), so core's `board-document.ts` spawns no `gh` and cannot stand for a closure that reaches one.
 * What these cases prove is the WALK: that a test with no header which imports a function of a module that spawns `gh` is charged `token`, naming the hop and the line, and that the line is located by shape. That needs a
 * module of that shape, not that one, so it is written here: an exported `resolveChromeBinary` beside a `publishToDraftRelease` that is the file's first `gh` spawn, under a header of the length the real one had so the
 * line is not 1. `gh` is spelled through `spell()`, as everywhere in this file: it is itself walked.
 */
export function syntheticBoardDocument(): string {
  return [...syntheticBoardDescription(), ...syntheticBoardChromeLookup(), ...syntheticBoardRenderLines(), ...syntheticBoardPublishLines()].join("\n");
}

function syntheticBoardDescription(): string[] {
  return [
    "// A stand-in for a module of the board that renders an edition and publishes it as a draft release (the shape #621 and #1458 are about).",
    "// It is not the board's: it spawns what the board's module used to, so the walk has a closure that reaches `gh`.",
    "//",
    "// The summary, the document and the chrome it renders with.",
    "import { execFileSync } from \"node:child_process\";",
    "import { existsSync } from \"node:fs\";",
    "",
  ];
}

function syntheticBoardChromeLookup(): string[] {
  return [
    "export function resolveChromeBinary(deps = {}) {",
    "  const exists = deps.exists ?? existsSync;",
    "  return [\"/usr/bin/chromium\", \"/usr/bin/google-chrome\"].find((candidate) => exists(candidate)) ?? null;",
    "}",
    "",
  ];
}

function syntheticBoardRenderLines(): string[] {
  return [
    "function renderPdfWithChrome(html, pdf) {",
    "  return execFileSync(resolveChromeBinary(), [\"--headless\", pdf, html]);",
    "}",
    "",
  ];
}

function syntheticBoardPublishLines(): string[] {
  return [
    "function publishToDraftRelease(pdf) {",
    `  const existing = execFileSync("${spell("g", "h")}", ["release", "view", "board-edition", "--json", "isDraft"]);`,
    `  return existing ? execFileSync("${spell("g", "h")}", ["release", "upload", "board-edition", pdf]) : renderPdfWithChrome("", pdf);`,
    "}",
    "",
    "function laterHelper() { return 1; }",
    "",
  ];
}

function removeFixtureProject(launchDirectory: string, directory: string): void {
  process.chdir(launchDirectory);
  rmSync(directory, { recursive: true, force: true });
}

export function spawnLineOf(source: string): number | null {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => /^function publishToDraftRelease\(/.test(line));
  if (start === -1) return null;
  const nextTop = lines.findIndex((line, i) => i > start && /^(?:export\s+)?(?:async\s+)?function\s/.test(line));
  const end = nextTop === -1 ? lines.length : nextTop;
  const inFunction = lines.findIndex((line, i) => i > start && i < end && SPAWNS_GH.test(line));
  const inFile = lines.findIndex((line) => SPAWNS_GH.test(line));
  return inFunction !== -1 && inFunction === inFile ? inFunction + 1 : null;
}

/**
 * Writes a module with a SAFE function (pure, no `gh`) beside a RISKY one (spawns `gh`), the shape of board-document.ts.
 * Reaching a module charges the importer for every export of it, because the walk scans the whole file's text, not only the export the caller imports.
 * @param directory the directory the module is written into
 * @param riskyFunctionName the name of the function that spawns `gh`
 */
export function writeSyntheticMixedModule(directory: string, riskyFunctionName: string): string {
  const fixture = join(directory, "mixed-module.mjs");
  writeFileSync(fixture, [
    "import { execFileSync } from \"node:child_process\";",
    "export function safeRender(x) { return String(x); }",
    `export function ${riskyFunctionName}() { execFileSync("${spell("g", "h")}", ["release", "view"]); }`,
  ].join("\n"));
  return fixture;
}
