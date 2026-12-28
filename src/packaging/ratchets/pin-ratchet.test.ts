/**
 * (#3232) THE RATCHET (`lib/test-runs/pin-ratchet.ts`) SHOWN ON THE FAILURE IT EXISTS FOR: two pull requests that each add ONE entry to a pinned
 * population are each green against their own base and must still be green merged, in EITHER order.
 *
 * A repository (in memory, `lib/git/memory-repository.test.support.ts`; the pairs that need git's own merge are in `pin-ratchet.e2e.test.ts`) holds a population (`pop/<name>`), its declarations (`declared.txt`, one `name: reason` per line, sorted, so two
 * branches that insert at different places merge without a textual conflict) and the OLD form's shared total (`count.txt`). Two branches add a
 * different entry each, declared, and bump the total the way each author honestly would. They are merged in both orders and each merge result
 * is judged against ITS first parent, which is what `merge_group` hands the gate (`HEAD^1`).
 *
 *   - the ratchet is GREEN at every merge, in both orders (the done-when);
 *   - `LEGACY_EXACT`, the old equality against a shared total, is RED at the SECOND merge in both orders: both authors changed `3` to `4`
 *     identically, which git merges without complaint into a total that is one short;
 *   - POSITIVE CONTROLS: an UNDECLARED entry is red under the ratchet, an entry whose declaration has no reason is red, and a branch that
 *     REMOVES one is green (`LEGACY_EXACT` is red on it, which is the second fault the ratchet drops);
 *   - the base is READ: an entry held at the base with no declaration passes only where a base was readable, so a green ratchet is not
 *     the strict form wearing its name;
 *   - (#3549) `changedSince` names the paths a change touches so a scan of the base can re-read only those, and says `null` (scan it all) where a deletion
 *     or a rename would make "nothing I read was touched" prove nothing; `judgePin` hands the scan that answer.
 *   - (#3245) `ci.yml`'s `gate` lays the tool out WITHOUT its `.git`: `ATOMAUT_TOOL_REPO` names the checkout it came from, and the ratchet runs
 *     there. Unset, empty, absent or not a repository of its own, the strict form runs. The last test reads the variable `gate` really sets.
 *     Off CI the form depends on where the checkout lives, so only the CI case is asserted.
 */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { memoryPinGit } from "../../lib/git/pin-git-memory.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { changedSince, judgePin, resolveBase, TOOL_REPO_ENV } from "../../lib/test-runs/pin-ratchet.ts";
import { declarationsIn, LEGACY_EXACT, QUEUE, scan, SEED, write, writeEntry, writeSeed } from "./pin-ratchet.test.support.ts";
import type { BaseScanReading, PinFixture } from "./pin-ratchet.types.ts";

function box(): PinFixture {
  const directory = temporaryDirectory("pin-ratchet-");
  const repository = new MemoryRepository(directory);
  return { directory, repo: repository, git: memoryPinGit(repository) };
}

/** In `at`, seeds `main`, then merges a branch adding the entry `q` under `reason` (null declares nothing). */
function mergeAddingQ(at: PinFixture, reason: string | null): void {
  seed(at);
  branchAdding(at, "q", reason);
  at.repo.checkout("main");
  at.repo.merge("adds-q");
}

function seed({ directory, repo }: PinFixture): void {
  writeSeed(directory);
  repo.commit("seed");
}

/**
 * A branch off `main` adding ONE entry.
 * @param at the repository
 * @param name the entry to add
 * @param reason the declared reason, or null to leave it undeclared
 */
function branchAdding(at: PinFixture, name: string, reason: string | null = `reason for ${name}`): void {
  at.repo.branch(`adds-${name}`, "main");
  writeEntry(at.directory, name, reason);
  at.repo.commit(`add ${name}`);
}

/**
 * The converted check at the tree `at` holds, against its first parent.
 * @param at the repository whose tree is judged
 * @param environment the environment variables the judgement reads, such as `GITHUB_EVENT_NAME`
 */
function ratchetAt(at: PinFixture, environment: NodeJS.ProcessEnv = QUEUE) {
  const { directory, git } = at;
  return judgePin({ repo: directory, paths: ["pop"], scan, current: scan(directory), declared: declarationsIn(directory), env: environment, git });
}

test("POSITIVE CONTROL: the seed is green under both forms, and the ratchet read a BASE", () => {
  const at = box();
    seed(at);
    commitNoteOnNext(at, "a change that adds nothing to the population");
    const verdict = ratchetAt(at);
    assert.deepEqual(verdict.undeclared, []);
    assert.match(verdict.judged, /^as a ratchet against /, "the base was not read, so the green below would be the strict form");
    assert.deepEqual(LEGACY_EXACT(at.directory), []);
    assert.deepEqual(scan(at.directory), SEED, "an empty population would make every verdict here vacuously green");
});

test("POSITIVE CONTROL: ONE change adding an UNDECLARED entry is red under the ratchet, naming it", () => {
  const at = box();
    mergeAddingQ(at, null);
    assert.deepEqual(ratchetAt(at).undeclared, ["q"]);
});

test("POSITIVE CONTROL: a declaration with no reason does not declare", () => {
  const at = box();
    mergeAddingQ(at, "  ");
    assert.deepEqual(ratchetAt(at).undeclared, ["q"]);
});

test("POSITIVE CONTROL: a change that REMOVES an entry is green under the ratchet and red under LEGACY_EXACT", () => {
  const at = box();
    seed(at);
    at.repo.branch("removes-b", "main");
    rmSync(join(at.directory, "pop/b"));
    at.repo.commit("remove b");
    at.repo.checkout("main");
    at.repo.merge("removes-b");
    assert.deepEqual(scan(at.directory), ["m", "y"]);
    assert.deepEqual(ratchetAt(at).undeclared, []);
    assert.equal(LEGACY_EXACT(at.directory).length, 1, "the old form fails on a shrink, which is a fault nobody has");
});

function legacyEntryHeldAtBase(at: PinFixture): void {
  seed(at);
  write(at.directory, "pop/legacy-entry", "");
  at.repo.commit("an entry that predates the ratchet, undeclared");
  commitNoteOnNext(at, "a later change");
  at.repo.refs.set("origin/main", at.repo.resolve("main"));
}

/**
 * Branches `next` off the current commit and commits a note with `message`; the note adds nothing to the population.
 * @param at the repository
 * @param message the commit message of the note
 */
function commitNoteOnNext(at: PinFixture, message: string): void {
  at.repo.branch("next");
  write(at.directory, "note", "x");
  at.repo.commit(message);
}

test("an entry the BASE already held needs no declaration, because the base was read", () => {
  const at = box();
    legacyEntryHeldAtBase(at);
    const ratchet = ratchetAt(at, {});
    assert.match(ratchet.judged, /^as a ratchet against /);
    assert.deepEqual(ratchet.undeclared, [], ratchet.judged);
});

test("POSITIVE CONTROL: the STRICT form, where no base can be read, grandfathers nothing and says why it ran", () => {
  const at = box();
    legacyEntryHeldAtBase(at);
    const inside = join(at.directory, "pop");
    const strict = judgePin({ repo: inside, paths: ["pop"], scan, current: scan(at.directory), declared: declarationsIn(at.directory), env: QUEUE, git: at.git });
    assert.match(strict.judged, /^strictly, with nothing grandfathered \(.*not a repository of its own/);
    assert.ok(strict.undeclared.includes("legacy-entry"), "an entry nobody declared is refused when there is no base to excuse it");
});

test("resolveBase: HEAD^1 on merge_group, the merge-base with origin/main on a pull request, and a REASON where neither can be read", () => {
  const at = box();
  seed(at);
  branchAdding(at, "c");
  at.repo.refs.set("origin/main", at.repo.resolve("main"));
  const main = at.repo.resolve("main");
  assert.deepEqual(resolveBase(at.directory, {}, at.git), { ref: main }, "a pull request branch's base is where it left origin/main");
  at.repo.checkout("main");
  at.repo.merge("adds-c");
  const afterC = at.repo.resolve("HEAD");
  writeEntry(at.directory, "p");
  at.repo.commit("add p");
  assert.deepEqual(resolveBase(at.directory, QUEUE, at.git), { ref: afterC }, "the queue's merge commit names the tip it merged into as its first parent");
  at.repo.refs.delete("origin/main");
  const unreadable = resolveBase(at.directory, {}, at.git);
    assert.ok("unreadable" in unreadable && /origin\/main/.test(unreadable.unreadable), JSON.stringify(unreadable));
});

/**
 * Judges the laid-out copy under `env`, where the strict form must run and grandfather nothing.
 * @param at the repository whose `pop` directory stands for the laid-out copy
 * @param label the case being judged, named in a failure
 * @param environment the environment variables to judge under, added to the queue's
 */
function assertGrandfathersNothing(at: PinFixture, label: string, environment: NodeJS.ProcessEnv): void {
  const strict = judgedFromLaidOutCopy(at, environment);
  assert.match(strict.judged, /^strictly, with nothing grandfathered \(/, label);
  assert.ok(strict.undeclared.includes("legacy-entry"), `${label}: nothing is grandfathered where no base was read`);
}

/**
 * A pin whose tool directory is NOT a repository (it sits inside `at`'s, as the gate's laid-out copy sits inside the project's), judged under `env`.
 * @param at the repository whose `pop` directory stands for the laid-out copy
 * @param environment the environment variables to judge under, added to the queue's
 */
function judgedFromLaidOutCopy(at: PinFixture, environment: NodeJS.ProcessEnv) {
  const laidOut = join(at.directory, "pop");
  return judgePin({ repo: laidOut, paths: ["pop"], scan, current: scan(at.directory), declared: declarationsIn(at.directory), env: { ...QUEUE, ...environment }, git: at.git });
}

test("#3245: where ATOMAUT_TOOL_REPO names the checkout, a laid-out copy is judged as a ratchet and the base grandfathers what it held", () => {
  const at = box();
    legacyEntryHeldAtBase(at);
    const ratchet = judgedFromLaidOutCopy(at, { [TOOL_REPO_ENV]: at.directory });
    assert.match(ratchet.judged, /^as a ratchet against /);
    assert.deepEqual(ratchet.undeclared, [], "an entry the base held is not demanded a declaration, which only a read base can say");
});

test("POSITIVE CONTROL (#3245): the variable unset, empty, absent or naming a directory inside another repository leaves the STRICT form, with its reason", () => {
  const at = box();
    legacyEntryHeldAtBase(at);
    const missing = join(at.directory, "no-such-directory");
    const inside = join(at.directory, "pop");
    for (const [label, environment] of [["unset", {}], ["empty", { [TOOL_REPO_ENV]: "" }], ["absent", { [TOOL_REPO_ENV]: missing }], ["inside another repository", { [TOOL_REPO_ENV]: inside }]] as const) {
      assertGrandfathersNothing(at, label, environment);
    }
});

/**
 * The base `changedSince` is asked against: the seed commit on `main`, then `next` branches off it.
 * @param at the repository to seed and branch from
 */
function branchFromSeed(at: PinFixture): string {
  seed(at);
  const base = at.repo.resolve("HEAD");
  at.repo.branch("next");
  return base;
}

test("#3549 changedSince: a committed edit, a committed addition, an uncommitted edit and an untracked file are each named, and nothing else", () => {
  const at = box();
    const base = branchFromSeed(at);
  write(at.directory, "pop/b", "edited");
  write(at.directory, "pop/added", "");
  at.repo.commit("an edit and an addition");
  write(at.directory, "pop/m", "edited, uncommitted");
  write(at.directory, "pop/untracked", "");
  assert.deepEqual([...(changedSince(at.directory, base, at.git) ?? [])].toSorted(compareCodeUnits), ["pop/added", "pop/b", "pop/m", "pop/untracked"],
      "the paths this change touches, and not `pop/y`, which it left alone");
});

test("#3549 changedSince: a deletion or a rename is `null`, because the base held a file the live tree no longer shows", () => {
  const at = box();
    const base = branchFromSeed(at);
  rmSync(join(at.directory, "pop/b"));
  at.repo.commit("remove b");
  assert.equal(changedSince(at.directory, base, at.git), null, "a deletion: scan the whole base");
  at.repo.checkout("main");
  at.repo.branch("renames");
  rmSync(join(at.directory, "pop/m"));
  write(at.directory, "pop/m-renamed", "");
  at.repo.commit("rename m");
  assert.equal(changedSince(at.directory, base, at.git), null, "a rename is a deletion of the old path");
  assert.equal(changedSince("/nonexistent-repository", "HEAD", at.git), null, "where git cannot say, it is `null` (scan it all), never an empty set");
});

test("#3549 judgePin: the scan of the base is handed the paths the change touched, and `null` after a deletion", () => {
  const at = box();
  branchFromSeed(at);
  at.repo.refs.set("origin/main", at.repo.resolve("main"));
  write(at.directory, "pop/b", "edited");
  at.repo.commit("edit b");
    const seen: (Set<string> | null)[] = [];
    const record = (root: string, { changed }: BaseScanReading): string[] => { seen.push(changed); return scan(root); };
    judgePin({ repo: at.directory, paths: ["pop"], scan: record, current: scan(at.directory), declared: declarationsIn(at.directory), env: {}, git: at.git });
    assert.deepEqual(seen.map((changed) => changed && [...changed]), [["pop/b"]], "the scan of the base saw the one path this change edited");
  rmSync(join(at.directory, "pop/y"));
  at.repo.commit("remove y");
    seen.length = 0;
    judgePin({ repo: at.directory, paths: ["pop"], scan: record, current: scan(at.directory), declared: declarationsIn(at.directory), env: {}, git: at.git });
    assert.deepEqual(seen, [null], "after a deletion the scan is told to read the whole base");
});
