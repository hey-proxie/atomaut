// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- throwaway git repositories in temporary directories, and the CLI run as a child process; nothing reaches `gh`
/** HEY-356: the command as CI runs it, over real git, and THE CONTRACT of the stand-in git: one list of cases, run against `titlesGitOf` and against `memoryTitlesGit`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { titlesGitOf } from "./test-titles-cli-program.ts";
import type { TitlesGit } from "./test-titles-cli.types.ts";
import { memoryTitles } from "../packaging/titles-git-memory/titles-git-memory.test.support.ts";
import type { Files } from "../packaging/titles-git-memory/titles-git-memory.test.support.types.ts";
import type { Contract, TitlesWorld, WorldMaker } from "./test-titles-cli.e2e.types.ts";
import type { CheckResult } from "./index.types.ts";

const CLI = fileURLToPath(new URL("./test-titles-cli.ts", import.meta.url));

/** A repository whose `main` holds `base` and whose branch `change` holds `head` on top of it. */
function repository(base: Files, head: Files): string {
  const directory = temporaryDirectory("test-titles-");
  fixtureGit(directory, "init", "-q", "-b", "main");
  commit(directory, base);
  fixtureGit(directory, "checkout", "-q", "-b", "change");
  commit(directory, head);
  return directory;
}

/**
 * Writes `files` (`null` deletes one) in the repository `directory` and commits them.
 * @param directory the repository
 * @param files each file's new text, by path
 */
function commit(directory: string, files: Files): void {
  for (const [path, text] of Object.entries(files)) put(join(directory, path), text);
  fixtureGit(directory, "add", "-A");
  fixtureGit(directory, "commit", "-q", "--allow-empty", "-m", "change");
}

function put(file: string, text: string | null): void {
  if (text === null) return rmSync(file);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function check(directory: string): CheckResult {
  const environment = sandboxGitEnvironment();
  delete environment.PR_BODY;
  const ran = spawnSync(process.execPath, [CLI, "--base", "main", "--head", "change", "--checkout", directory], { env: environment, encoding: "utf8" });
  return { status: ran.status, out: `${ran.stdout}${ran.stderr}`.trimEnd() };
}

test("HEY-356: moving plain, templated and helper-registered tests between files, a fixture included, is green", () => {
  const directory = repository(
    { "src/big.test.ts": `test("plain", f);\nfor (const n of N) test(\`row \${n}\`, f);\nconst both = (name) => test(name, f);\n`, "src/other.test.ts": `test("stays", f);\n` },
    { "src/big.test.ts": null, "src/split.test.ts": `test("plain", f);\n`, "src/rows.test.ts": "for (const n of N) test(`row ${n}`, f);\n", "src/fixtures/both.ts": "export const both = (name) => test(name, f);\n" },
  );
  const { status, out } = check(directory);
  assert.equal(status, 0, out);
  assert.match(out, /green: no test title is gone$/);
  assert.match(out, /note: src\/big\.test\.ts: titles that are not plain strings fell from 2 to 0/, "a file whose count falls is said, and does not fail the check");
});

test("HEY-356: a title that is gone is printed with its file, and the output ends with the exact line to add", () => {
  const { status, out } = check(repository({ "src/a.test.ts": `test("one", f);\ntest("two", f);\ntest("three", f);\n` }, { "src/a.test.ts": `test("one", f);\n` }));
  assert.equal(status, 1);
  assert.deepEqual(out.split("\n").slice(0, 2), ["gone: src/a.test.ts: two", "gone: src/a.test.ts: three"]);
  assert.match(out, /\nTests-removed: 2 -- <why>$/);
});

/** `main` holds `a.ts`; the branch `change` changes it, adds `b.ts`, and `main` moves on with `later.ts`. */
const CONTRACT: Contract = { base: { "src/a.ts": "one\n" }, head: { "src/a.ts": "two\n", "src/b.ts": "b\n" }, later: { "src/later.ts": "later\n" } };

const real = copiedRepository("titles-git-contract-", (directory) => {
  fixtureGit(directory, "init", "-q", "-b", "main");
  commit(directory, CONTRACT.base);
  const base = fixtureGit(directory, "rev-parse", "HEAD").trim();
  fixtureGit(directory, "checkout", "-q", "-b", "change");
  commit(directory, CONTRACT.head);
  fixtureGit(directory, "checkout", "-q", "main");
  commit(directory, CONTRACT.later);
  return { dir: directory, base };
});

function memory(): TitlesWorld {
  const at = memoryTitles(CONTRACT.base, CONTRACT.head);
  at.history.checkout("main");
  const base = at.history.resolve("main");
  at.commit(CONTRACT.later);
  return { git: at.git, base };
}

function onDisk(): TitlesWorld {
  const { dir: directory, base } = real();
  return { git: titlesGitOf(directory), base };
}

for (const [name, world] of [["git", onDisk], ["memory", memory]] as const) casesFor(name, world);

function casesFor(name: string, world: WorldMaker): void {
  test(`${name}: the merge base is where the branch left, and an unknown revision throws`, () => {
    const { git, base } = world();
    assert.equal(git.mergeBase("main", "change"), base);
    assert.throws(() => git.mergeBase("main", "no-such-rev"));
  });
  test(`${name}: a revision's files are listed as plain ones, and each blob's text is read, one file or two alike`, () => assertFiles(world().git));
}

function assertFiles(git: TitlesGit): void {
  const files = [...git.filesOf("change")].toSorted((a, b) => a.path.localeCompare(b.path));
  assert.deepEqual(files.map(({ mode, path }) => [mode, path]), [["100644", "src/a.ts"], ["100644", "src/b.ts"]]);
  const texts = git.textsOfBlobs(files.map(({ sha }) => sha));
  assert.deepEqual(files.map(({ sha }) => texts.get(sha)), ["two\n", "b\n"]);
  assert.throws(() => git.textsOfBlobs(["0".repeat(40)]), /no blob/);
}

test("git: a symbolic link and an executable are told apart from a plain file by their mode", () => {
  const directory = temporaryDirectory("titles-git-modes-");
  fixtureGit(directory, "init", "-q", "-b", "main");
  writeFileSync(join(directory, "run.ts"), "run\n", { mode: 0o755 });
  symlinkSync("run.ts", join(directory, "link.ts"));
  fixtureGit(directory, "add", "-A");
  fixtureGit(directory, "commit", "-q", "-m", "modes");
  assert.deepEqual(titlesGitOf(directory).filesOf("HEAD").map(({ mode, path }) => [path, mode]), [["link.ts", "120000"], ["run.ts", "100755"]]);
});
