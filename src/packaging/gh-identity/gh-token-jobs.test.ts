// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: GH_TOKEN
/**
 * The regex in the last test accepts two spellings of the same module: `agent-org/src/...` where the tool sat in the monorepo, and `../...` since this file lives beside it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { localImports } from "../../lib/local-import-closure.ts";
import { SPAWNS_GH } from "../../acceptance-commands/command-classes-and-declarations.ts";
import type { FixtureCheck, Job } from "./gh-token-jobs.test.types.ts";

/**
 * The jobs of the project at `root` whose tests can reach a `gh` spawn and declare no GH_TOKEN.
 * A CI job that can reach `gh` must carry GH_TOKEN, and reaching it is transitive, through local imports.
 *
 * @param root the project directory, holding `.github/workflows/ci.yml`
 */
function offendersAt(root: string): string[] {
  const offenders: string[] = [];
  const ciText = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  for (const job of jobs(ciText)) {
    const reaching = filesReachingGh(root, job);
    if (reaching.length > 0 && !job.hasToken) {
      offenders.push(`${job.name} (via ${reaching.map((f) => f.slice(root.length + 1)).join(", ")})`);
    }
  }
  return offenders;
}

/**
 * The test files of a job, under `root`, whose walk reaches a `gh` spawn.
 *
 * @param root the project directory the job's globs are relative to
 * @param job a job with its literal test globs
 */
function filesReachingGh(root: string, job: Job): string[] {
  const entries = job.globs.flatMap((glob) => filesMatching(root, glob));
  return entries.filter((f) => reachesGh(f));
}

/**
 * Each job of a ci.yml, its literal test globs, and whether it declares GH_TOKEN.
 *
 * Parsed by indentation rather than with a YAML library, the same way `lab-job.mjs` slices its catalogue
 * and for the same reason: this package may not take a YAML dependency (ADR 0004). The ANTI-VACUITY
 * assertion below is what makes that safe — a parse that finds no jobs FAILS rather than passing over an
 * empty set, which is this repository's most-recorded defect and the one a source scrape invites.
 *
 * @param ciText the text of a ci.yml
 */
function jobs(ciText: string): Job[] {
  const found: Job[] = [];
  let current: Job | null = null;
  for (const line of ciText.split("\n")) {
    current = readJobLine(found, current, line);
  }
  if (current) found.push(current);
  return found;
}

/**
 * Reads one line of a ci.yml into the job it belongs to, closing the previous job into `found` at a job header.
 *
 * @param found the jobs already closed, which a job header appends the previous job to
 * @param current the job the lines so far belong to, or null before the first job header
 * @param line one line of a ci.yml
 */
function readJobLine(found: Job[], current: Job | null, line: string): Job | null {
  const head = /^ {2}([a-zA-Z][\w-]*):\s*$/.exec(line);
  const job = head ? openJob(found, current, head[1]) : current;
  if (job === null) return null;
  if (/GH_TOKEN:/.test(line)) job.hasToken = true;
  for (const m of line.matchAll(/["'](packages\/[^"']*\.test\.ts)["']/g)) job.globs.push(m[1]);
  return job;
}

/**
 * Starts a job named `name`, after closing the job before it into `found`.
 *
 * @param found the jobs already closed, which the previous job is appended to
 * @param previous the job before this one, or null when this is the first
 * @param name the job's name, from its header line
 */
function openJob(found: Job[], previous: Job | null, name: string): Job {
  if (previous !== null) found.push(previous);
  return { name, globs: [], hasToken: false };
}

/**
 * The files a shell glob like `packages/lab/src/packaging/board-*.test.ts` would match, under `root`.
 *
 * @param root the project directory the glob is relative to
 * @param glob a test glob from a ci.yml job, relative to `root`
 */
function filesMatching(root: string, glob: string): string[] {
  const directory = join(root, dirname(glob));
  if (!existsSync(directory)) return [];
  const pattern = new RegExp(`^${dirname(glob) === glob ? glob : glob.slice(dirname(glob).length + 1)}$`
    .replaceAll('*', "[^/]*").replaceAll('.', String.raw`\.`).replaceAll(String.raw`[^/]\*`, "[^/]*"));
  return readdirSync(directory).filter((f) => pattern.test(f)).map((f) => join(directory, f));
}

/**
 * Can a `gh` spawn be reached from this file, through any depth of local imports?
 * The walk follows local imports to any depth, since a test file may name no spawn itself and grepping the test files alone finds nothing.
 * `localImports` is shared with `acceptance-commands.ts` rather than copied: two independently-drifting copies of the import walk is this repo's most-recorded defect shape.
 * The spawns this guard reads are the token charge's (`SPAWNS_GH`), so a spelling only one of the two recognised would be missed by the other.
 *
 * @param entry the file to start the walk from
 * @param seen the files this walk has already visited, so a cycle of imports ends
 */
function reachesGh(entry: string, seen = new Set<string>()): boolean {
  if (seen.has(entry) || !existsSync(entry)) return false;
  seen.add(entry);
  if (SPAWNS_GH.test(readFileSync(entry, "utf8"))) return true;
  return localImports(entry).some((next) => reachesGh(next, seen));
}

/** The spawn of `command`, spelled so that THIS file does not itself contain a charged `gh` spawn. */
const spawnOf = (command: string[]) =>
  `import { execFile } from "node:child_process";\nexecFile("${command[0]}", ${JSON.stringify(command.slice(1))}, () => {});\n`;
const GH = ["g", "h"].join("");

/**
 * Runs `check` against a fixture project and removes it, whatever `check` does.
 *
 * @param boardEnvironment the env line the board job declares, such as `GH_TOKEN: ...`, or empty for none
 * @param check the assertions to run, given the fixture's root directory
 */
function withFixture(boardEnvironment: string, check: FixtureCheck): void {
  const root = fixtureProject(boardEnvironment);
  try { check(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

/**
 * (#3233) A project built here, not a11ign's checkout: the verdict is about the walker, not about a11ign's jobs.
 *
 * @param boardEnvironment the env line the board job declares, or empty for none
 */
function fixtureProject(boardEnvironment: string): string {
  const root = mkdtempSync(join(tmpdir(), "gh-token-jobs-project-"));
  const tests = join(root, "packages/lab/src/packaging");
  mkdirSync(tests, { recursive: true });
  mkdirSync(join(root, ".github/workflows"), { recursive: true });
  writeFileSync(join(tests, "board-x.test.ts"), 'import "./helper.mjs";\n');
  writeFileSync(join(tests, "helper.mjs"), 'import "./deep.mjs";\n');
  writeFileSync(join(tests, "deep.mjs"), spawnOf([GH, "issue", "list"]));
  writeFileSync(join(tests, "plain.test.ts"), spawnOf(["git", "status"]));
  writeFileSync(join(root, ".github/workflows/ci.yml"), [
    "jobs:",
    "  board:",
    ...(boardEnvironment ? ["    env:", `      ${boardEnvironment}`] : []),
    "    steps:",
    "      - run: node --test \"packages/lab/src/packaging/board-*.test.ts\"",
    "  ts:",
    "    steps:",
    "      - run: node --test \"packages/lab/src/packaging/plain.test.ts\"",
    "",
  ].join("\n"));
  return root;
}

test("a ci.yml parses into its real jobs — a scrape that finds nothing must FAIL, not pass vacuously", () => {
  withFixture("", (root) => {
    const parsed = jobs(readFileSync(join(root, ".github/workflows/ci.yml"), "utf8"));
    assert.deepEqual(parsed.map((j) => j.name), ["board", "ts"], "both jobs are found by name");
    assert.deepEqual(parsed[0].globs, ["packages/lab/src/packaging/board-*.test.ts"]);
    assert.equal(parsed[0].hasToken, false);
  });
});

test("a test reaches `gh` only TRANSITIVELY — the premise this guard rests on", () => {
  withFixture("", (root) => {
    const entry = join(root, "packages/lab/src/packaging/board-x.test.ts");
    assert.doesNotMatch(readFileSync(entry, "utf8"), SPAWNS_GH, "the entry names no spawn directly");
    assert.ok(reachesGh(entry), "the spawn two imports away must be reached");
  });
});

test("a job whose tests can reach a `gh` spawn is an offender until it declares GH_TOKEN", () => {
  withFixture("", (root) => {
    assert.deepEqual(offendersAt(root), ["board (via packages/lab/src/packaging/board-x.test.ts)"],
      "`ts` reaches no spawn and is not named; `board` reaches one and declares nothing");
  });
  withFixture("GH_TOKEN: ${{ github.token }}", (root) => {
    assert.deepEqual(offendersAt(root), []);
  });
});

test("#1449: the walker reaches a gh spawn made through `execFile`, and not an `execFile` of another command", () => {
  const directory = mkdtempSync(join(tmpdir(), "gh-token-jobs-"));
  try {
    assertExecFileSpawnsCounted(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * Writes a `gh` spawn and a spawn of another command into `directory`, and checks that only the first one is reached.
 *
 * @param directory an empty directory the two fixture files are written into
 */
function assertExecFileSpawnsCounted(directory: string): void {
  const entry = join(directory, "spawns.mjs");
  writeFileSync(entry, `import { execFile } from "node:child_process";\nexecFile("${["g", "h"].join("")}", ["issue", "list"], () => {});\n`);
  assert.ok(reachesGh(entry), "an execFile spawn of gh must count, or a job running it is missed");
  const control = join(directory, "other.mjs");
  writeFileSync(control, `import { execFile } from "node:child_process";\nexecFile("${["gi", "t"].join("")}", ["status"], () => {});\n`);
  assert.equal(reachesGh(control), false, "CONTROL: an execFile spawn of another command does not");
}

test("#1449: this guard reads the token charge's ONE spawn regex -- it imports SPAWNS_GH and declares none of its own", () => {
  const source = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const code = source.split("\n").filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line)).join("\n");
  assert.match(code, /import\s*\{\s*SPAWNS_GH\s*\}\s*from\s*"(?:[^"]*agent-org\/src\/|(?:\.\.\/)+)acceptance-commands(?:\/command-classes-and-declarations)?\.ts"/,
    "SPAWNS_GH must come from acceptance-commands (its command-classes-and-declarations module), the regex the token charge itself uses");
  assert.doesNotMatch(code, /\b(?:const|let|var)\s+SPAWNS_GH\b/,
    "a local SPAWNS_GH is a second copy of the charge's list -- the drift #1449 was filed about");
});
