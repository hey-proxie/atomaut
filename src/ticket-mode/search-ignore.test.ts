// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a temporary directory; `rg` is run only when it is on PATH
/** HEY-159: the board's block of ignore patterns, written where one block covers every clone and worktree */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { BLOCK_BEGIN, BLOCK_END, ignoreFolders, liveIgnoreSeams, withBlock, writeSearchIgnores } from "./search-ignore.ts";

/** A host: worktrees under `<dir>/wt`, and two clones in `<dir>/repos`. */
function layout() {
  const dir = tmpDir("search-ignore-");
  return { dir, settings: { worktreeRoot: join(dir, "wt"), clones: { a: join(dir, "repos", "a"), b: join(dir, "repos", "b") } } };
}

test("HEY-159: the block goes into .ignore and .rgignore of the worktree root and of each clones' parent", () => {
  const { dir, settings } = layout();
  const lines: string[] = [];
  const written = writeSearchIgnores(settings, liveIgnoreSeams((line) => lines.push(line)));
  assert.equal(written.length, 4, "two folders, two files each");
  for (const name of [".ignore", ".rgignore"]) {
    assert.match(readFileSync(join(dir, "wt", name), "utf8"), /^# agent-org: begin \(HEY-159\)\n\/\*\/\*\/results\/\n\/\*\/\*\/captures\/\n\*\.har\n# agent-org: end\n$/);
    assert.match(readFileSync(join(dir, "repos", name), "utf8"), /^# agent-org: begin \(HEY-159\)\n\/\*\/results\/\n\/\*\/captures\/\n\*\.har\n# agent-org: end\n$/);
  }
  assert.deepEqual(lines, []);
  assert.deepEqual([...ignoreFolders(settings).keys()].sort(), [join(dir, "repos"), join(dir, "wt")]);
});

test("HEY-159: the person's own lines are kept, and a block that is already right is not written again", () => {
  const { dir, settings } = layout();
  mkdirSync(join(dir, "wt"), { recursive: true });
  writeFileSync(join(dir, "wt", ".ignore"), "my-notes/\n");
  writeSearchIgnores(settings, liveIgnoreSeams(() => {}));
  const first = readFileSync(join(dir, "wt", ".ignore"), "utf8");
  assert.ok(first.startsWith("my-notes/\n"), "the person's line stays first");
  assert.ok(first.includes(BLOCK_BEGIN));
  assert.deepEqual(writeSearchIgnores(settings, liveIgnoreSeams(() => {})), [], "nothing changes the second time");
  writeFileSync(join(dir, "wt", ".ignore"), `top\n${BLOCK_BEGIN}\nold-pattern/\n${BLOCK_END}\nbottom\n`);
  writeSearchIgnores(settings, liveIgnoreSeams(() => {}));
  const replaced = readFileSync(join(dir, "wt", ".ignore"), "utf8");
  assert.match(replaced, /^top\n# agent-org: begin[\s\S]*\*\.har\n# agent-org: end\nbottom\n$/);
  assert.doesNotMatch(replaced, /old-pattern/);
});

/**
 * Run `body` with the folder `dir` that cannot be written, and give it back its mode after.
 *
 * @param dir the folder
 * @param body what to run while it cannot be written
 */
function whileUnwritable(dir: string, body: () => void): void {
  chmodSync(dir, 0o500);
  attemptRestoring(dir, body);
}

/**
 * Run `body`, and give the folder `dir` its mode back whatever it does.
 *
 * @param dir the folder
 * @param body what to run
 */
function attemptRestoring(dir: string, body: () => void): void {
  try {
    body();
  } finally {
    chmodSync(dir, 0o700);
  }
}

test("HEY-159: a folder that cannot be written is one line in the log for each file, and never a throw", { skip: process.getuid?.() === 0 }, () => {
  const { dir, settings } = layout();
  mkdirSync(join(dir, "wt"), { recursive: true });
  const lines: string[] = [];
  const written: string[] = [];
  whileUnwritable(join(dir, "wt"), () => written.push(...writeSearchIgnores(settings, liveIgnoreSeams((line) => lines.push(line)))));
  assert.equal(written.length, 2, "the clones' parent is still written");
  assert.equal(lines.length, 2, "one line for each file of the folder that failed");
  assert.match(lines[0]!, /^search ignore: .*\.ignore cannot be written: /);
});

test("HEY-159: withBlock appends to a file with no trailing newline and to an empty one", () => {
  assert.equal(withBlock("", ["x/"]), `${BLOCK_BEGIN}\nx/\n${BLOCK_END}\n`);
  assert.equal(withBlock("a", ["x/"]), `a\n${BLOCK_BEGIN}\nx/\n${BLOCK_END}\n`);
});

const hasRg = spawnSync("rg", ["--version"]).status === 0;

test("HEY-159: rg skips a repository's results folder and still lists one deeper in a source tree", { skip: !hasRg }, () => {
  const { dir, settings } = layout();
  const files = ["wt/HEY-1/repo/results/x.html", "wt/HEY-1/repo/src/results/y.ts", "wt/HEY-1/repo/src/z.ts", "wt/HEY-1/repo/dump.har", "repos/a/captures/c.html", "repos/a/src/d.ts"];
  for (const file of files) { mkdirSync(join(dir, file, ".."), { recursive: true }); writeFileSync(join(dir, file), "foresay\n"); }
  writeSearchIgnores(settings, liveIgnoreSeams(() => {}));
  const listed = (folder: string) => spawnSync("rg", ["--files"], { cwd: join(dir, folder), encoding: "utf8" }).stdout.split("\n").filter((line) => line !== "" && !line.endsWith("ignore")).sort();
  assert.deepEqual(listed("wt"), ["HEY-1/repo/src/results/y.ts", "HEY-1/repo/src/z.ts"]);
  assert.deepEqual(listed("repos"), ["a/src/d.ts"]);
});
