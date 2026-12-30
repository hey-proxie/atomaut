/**
 * The refusals of a grown baseline, over a repository in memory. The checks that read the whole tree and start ESLint or git are in `blocking-calls-ratchet.e2e.test.ts`.
 * A rise in the baseline has no exception: no declaration excuses one.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { memoryPinGit } from "../../lib/git/pin-git-memory.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { BASELINE_FILE, baselineText, countsGrowthAgainstBase, FIRST_BASELINE, grownFrom, growthAgainstBase } from "./blocking-calls-growth-fixture.ts";
import type { GrowthReads } from "./blocking-calls-growth-fixture.types.ts";
import type { BaselineSeed } from "./blocking-calls-ratchet.types.ts";

/** A branch whose `main` lists `files` in its baseline, and what rewrites that list on the branch. */
function branchOffBaseline(files: readonly string[]) {
  const box = branchOffMain({ file: BASELINE_FILE, text: baselineText(files) });
  return { ...box, list: (listed: readonly string[]) => box.write(BASELINE_FILE, baselineText(listed)) };
}

/** A repository whose `origin/main` holds what `seed` wrote, with a branch off it checked out: how it is read, and how a file of it is written. */
function branchOffMain(seed: BaselineSeed) {
  const directory = temporaryDirectory("blocking-calls-");
  const repository = new MemoryRepository(directory);
  const write = (file: string, text: string): void => writeFileSync(join(directory, file), text);
  write(seed.file, seed.text);
  repository.commit("base");
  repository.branch("origin/main");
  repository.checkout("main");
  repository.branch("changes");
  const reads: GrowthReads = { pin: memoryPinGit(repository), textAt: (_, ref, file) => repository.files(ref).get(file) ?? null, renamed: () => new Map() };
  return { dir: directory, write, judge: () => growthAgainstBase(directory,{ environment: {}, reads }), reads, judgeCounts: (changed: Partial<GrowthReads> = {}) => countsGrowthAgainstBase(directory, { environment: {}, reads: { ...reads, ...changed } }) };
}

test("NEGATIVE CONTROL: a branch that adds a file to the baseline is refused against its base, naming the file, and one that drops a file is not", () => {
  const box = branchOffBaseline(FIRST_BASELINE);
  box.list([...FIRST_BASELINE, "src/ticket-mode/pool-start/pool-start.ts"]);
  const added = box.judge();
  assert.equal(added.judged, "against the base", "the base was read, so the refusal is the base's and not the first baseline's");
  assert.deepEqual(added.grown, ["src/ticket-mode/pool-start/pool-start.ts"]);
  box.list(FIRST_BASELINE.slice(1));
  assert.deepEqual(box.judge().grown, [], "CONTROL: a file dropped is a shrink, which passes");
});

test("NEGATIVE CONTROL: a file converted and dropped earlier cannot come back, though the first baseline listed it", () => {
  const box = branchOffBaseline(FIRST_BASELINE.slice(1));
  box.list(FIRST_BASELINE);
  assert.deepEqual(box.judge().grown, [FIRST_BASELINE[0]]);
  assert.deepEqual(grownFrom(FIRST_BASELINE, FIRST_BASELINE, { repo: box.dir }), [], "CONTROL: the first baseline alone would have let it back, which is why the base is read");
});

test("a base with no baseline file yet is judged against the first baseline, as the pull request that adds the file is", () => {
  const box = branchOffMain({ file: "README", text: "before the ratchet\n" });
  box.write(BASELINE_FILE, baselineText([...FIRST_BASELINE, "src/ticket-mode/pool-start/pool-start.ts"]));
  const first = box.judge();
  assert.equal(first.judged, "against the base");
  assert.deepEqual(first.grown, ["src/ticket-mode/pool-start/pool-start.ts"], "the first baseline stands in for the missing one, so even the first pull request cannot list more");
});

const countsText = (fileCalls: Record<string, number>): string => JSON.stringify({ files: [], commands: {}, fileCalls });

test("NEGATIVE CONTROL: a count raised against the base is refused, as is a module the base did not count, and a lowered count passes", () => {
  const box = branchOffMain({ file: BASELINE_FILE, text: countsText({ "src/lib/a.ts": 2, "src/lib/b.ts": 1 }) });
  const list = (counts: Record<string, number>) => box.write(BASELINE_FILE, countsText(counts));
  list({ "src/lib/a.ts": 3, "src/lib/b.ts": 1 });
  assert.deepEqual(box.judgeCounts(), { grown: ["src/lib/a.ts"], judged: "against the base" });
  list({ "src/lib/a.ts": 2, "src/lib/b.ts": 1, "src/lib/c.ts": 1 });
  assert.deepEqual(box.judgeCounts().grown, ["src/lib/c.ts"]);
  list({ "src/lib/a.ts": 1 });
  assert.deepEqual(box.judgeCounts().grown, [], "CONTROL: a lowered count and a module taken out are shrinks");
});

test("a module that is split keeps its calls: they may move between it and its own folder while the two together make no more", () => {
  const box = branchOffMain({ file: BASELINE_FILE, text: countsText({ "src/lib/a.ts": 3, "src/lib/a/b.ts": 1 }) });
  const grownWith = (counts: Record<string, number>): string[] => {
    box.write(BASELINE_FILE, countsText(counts));
    return box.judgeCounts().grown;
  };
  assert.deepEqual(grownWith({ "src/lib/a.ts": 1, "src/lib/a/b.ts": 1, "src/lib/a/c.ts": 1, "src/lib/a/d/e.ts": 1 }), [], "into new parts, at any depth");
  assert.deepEqual(grownWith({ "src/lib/a/b.ts": 1, "src/lib/a/c.ts": 3 }), [], "all of them, so the module itself makes none");
  assert.deepEqual(grownWith({ "src/lib/a.ts": 4 }), [], "back out of a part");
});

test("NEGATIVE CONTROL: a split that makes one call more is refused, and so is a call that moves anywhere but the module's own folder", () => {
  const box = branchOffMain({ file: BASELINE_FILE, text: countsText({ "src/lib/a.ts": 3 }) });
  const grownWith = (counts: Record<string, number>): string[] => {
    box.write(BASELINE_FILE, countsText(counts));
    return box.judgeCounts().grown;
  };
  assert.deepEqual(grownWith({ "src/lib/a.ts": 2, "src/lib/a/b.ts": 2 }), ["src/lib/a/b.ts"]);
  assert.deepEqual(grownWith({ "src/lib/a.ts": 2, "src/lib/b.ts": 1 }), ["src/lib/b.ts"], "a module beside it");
  assert.deepEqual(grownWith({ "src/lib/a.ts": 2, "src/lib/ab/c.ts": 1 }), ["src/lib/ab/c.ts"], "a folder whose name only starts the same");
  assert.deepEqual(grownWith({ "src/lib/a.ts": 2, "src/lib/z/b.ts": 1 }), ["src/lib/z/b.ts"], "the folder of a module that the base did not count");
});

test("a base with no counts yet judges none, as for the pull request that adds them", () => {
  const box = branchOffMain({ file: BASELINE_FILE, text: baselineText(FIRST_BASELINE) });
  box.write(BASELINE_FILE, countsText({ "src/lib/a.ts": 2 }));
  assert.deepEqual(box.judgeCounts(), { grown: [], judged: "not judged: the base has no counts yet" });
});

/** Git's rename of the counted module to `b.ts`, answered only when a `ref` is given to compare with. */
const renamedToB = (_: string, ref: string): Map<string, string> => new Map(ref ? [["b.ts", "src/lib/a.ts"]] : []);

test("a counted module that moved answers with its new path, by git's rename or by its name once the old file is gone", () => {
  const box = branchOffMain({ file: BASELINE_FILE, text: countsText({ "src/lib/a.ts": 2 }) });
  box.write(BASELINE_FILE, countsText({ "b.ts": 2 }));
  assert.deepEqual(box.judgeCounts({ renamed: renamedToB }).grown, [], "git names the move");
  box.write(BASELINE_FILE, countsText({ "a.ts": 2 }));
  assert.deepEqual(box.judgeCounts().grown, [], "the same name and count, with the old file gone");
  mkdirSync(join(box.dir, "src/lib"), { recursive: true });
  box.write("src/lib/a.ts", "still here");
  assert.deepEqual(box.judgeCounts().grown, ["a.ts"], "CONTROL: the old file is in this checkout, so nothing moved");
});

test("a branch that drops every count is a shrink, and a base that cannot be read judges nothing and says why", () => {
  const box = branchOffMain({ file: BASELINE_FILE, text: countsText({ "src/lib/a.ts": 2 }) });
  box.write(BASELINE_FILE, baselineText(FIRST_BASELINE));
  assert.deepEqual(box.judgeCounts(), { grown: [], judged: "against the base" });
  const bare = new MemoryRepository(temporaryDirectory("blocking-calls-bare-"));
  const reads: GrowthReads = { ...box.reads, pin: memoryPinGit(bare) };
  const unread = countsGrowthAgainstBase(temporaryDirectory("blocking-calls-unread-"), { environment: {}, reads });
  assert.deepEqual(unread.grown, []);
  assert.match(unread.judged, /^not judged \(.+\)$/);
});
