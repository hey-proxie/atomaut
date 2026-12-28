/**
 * The board's counts of synchronous calls against a base (HEY-490): what a branch took over from its merge base fails nothing, and what it brings itself does. Each case is a repository in memory with a branch off `origin/main`.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { memoryPinGit } from "../../lib/git/pin-git-memory.test.support.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { BASELINE_FILE, baselineIn } from "../../packaging/blocking-calls/blocking-calls-growth-fixture.ts";
import { boardCounts, countsAtBase } from "./base-counts.test.support.ts";
import { judgeCounts } from "./synchronous-calls.test.support.ts";
import type { MainCounts } from "./synchronous-calls.types.ts";

const SERVER = "src/ticket-mode/server.ts";
const OLD = "src/lib/old.ts";
const SEEDS = [SERVER];

/** A module that reads `reads` files synchronously. */
const reading = (reads: number): string => `import { readFileSync } from "node:fs";\n${"readFileSync(\"a\");\n".repeat(reads)}`;

/**
 * A branch off an `origin/main` whose board module makes `made` calls, listed as `listed`, beside a module of one call that the board does not import.
 * @param main what `origin/main` holds
 * @param main.made the calls its board module makes
 * @param main.listed the count its baseline lists for that module
 */
function branchOffMain({ made, listed }: MainCounts) {
  const directory = temporaryDirectory("base-counts-");
  const repository = new MemoryRepository(directory);
  const write = (file: string, text: string): void => {
    mkdirSync(dirname(join(directory, file)), { recursive: true });
    writeFileSync(join(directory, file), text);
  };
  const list = (count: number, file = SERVER): void => write(BASELINE_FILE, JSON.stringify({ files: [], commands: {}, fileCalls: { [file]: count } }));
  write(SERVER, reading(made));
  write(OLD, reading(1));
  write("plugins/none.ts", "export {};\n");
  list(listed);
  repository.commit("base");
  repository.branch("origin/main");
  repository.checkout("main");
  repository.branch("changes");
  const moves = new Map<string, string>();
  const atBase = () => countsAtBase(directory, { seeds: SEEDS, environment: {}, git: memoryPinGit(repository), renamed: () => moves });
  const judge = (base = atBase) => judgeCounts(boardCounts(SEEDS, (file) => repository.files("HEAD").get(file) ?? null), present(baselineIn(directory).fileCalls, "the file calls recorded at the baseline"), base);
  const commit = (file: string, text: string): void => {
    write(file, text);
    repository.commit("change");
  };
  return { judge, commit, list, write, repository, moves };
}

const PASSES = { over: [], unneeded: [] };

test("NEGATIVE CONTROL: a call that reached main unlisted fails no branch, and one more call of the branch's own does", () => {
  const box = branchOffMain({ made: 2, listed: 1 });
  assert.deepEqual(box.judge(), PASSES);
  assert.deepEqual(box.judge(() => null).over, [`${SERVER}: 2 synchronous calls, 1 listed`], "CONTROL: with no base to read, the list alone holds it");
  box.commit(SERVER, reading(3));
  assert.deepEqual(box.judge().over, [`${SERVER}: 3 synchronous calls, 1 listed`]);
});

test("NEGATIVE CONTROL: a list main left too high fails no branch, and a call the branch removes, or a count it raises, does", () => {
  const box = branchOffMain({ made: 2, listed: 3 });
  assert.deepEqual(box.judge(), PASSES);
  box.list(4);
  assert.deepEqual(box.judge().unneeded, [`${SERVER}: 4 listed, 2 made`]);
  box.list(3);
  box.commit(SERVER, reading(1));
  assert.deepEqual(box.judge().unneeded, [`${SERVER}: 3 listed, 1 made`]);
});

test("NEGATIVE CONTROL: a module main has, which the branch is the first to import, is the branch's own", () => {
  const box = branchOffMain({ made: 1, listed: 1 });
  box.commit(SERVER, `${reading(1)}import "../lib/old.ts";\n`);
  assert.deepEqual(box.judge().over, [`${OLD}: 1 synchronous calls, 0 listed`]);
});

test("a renamed module keeps what it took over from main, under its new path", () => {
  const box = branchOffMain({ made: 2, listed: 1 });
  const moved = "src/ticket-mode/moved.ts";
  box.write(moved, reading(2));
  box.commit(SERVER, 'import "./moved.ts";\n');
  box.list(1, moved);
  assert.deepEqual(box.judge().over, [`${moved}: 2 synchronous calls, 1 listed`], "CONTROL: with no rename named, the new path is the branch's own");
  box.moves.set(moved, SERVER);
  assert.deepEqual(box.judge(), PASSES);
});

test("the base is read where the branch left main, not at main's tip", () => {
  const box = branchOffMain({ made: 1, listed: 1 });
  box.repository.checkout("main");
  box.commit(SERVER, reading(2));
  box.repository.refs.set("origin/main", box.repository.resolve("main"));
  box.repository.checkout("changes");
  box.commit(SERVER, reading(2));
  assert.deepEqual(box.judge().over, [`${SERVER}: 2 synchronous calls, 1 listed`], "main's second call came after the branch left, so the branch's own counts");
});

test("a folder that is no repository has no base", () => {
  const bare = new MemoryRepository(temporaryDirectory("base-counts-bare-"));
  assert.equal(countsAtBase(temporaryDirectory("base-counts-unread-"), { seeds: SEEDS, environment: {}, git: memoryPinGit(bare) }), null);
});
