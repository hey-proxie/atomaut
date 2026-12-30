/** module: when the release read runs, what it marks and what a failed read keeps (HEY-595). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { overlapWait } from "../board-view/file-holds/overlap-hold.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Wait } from "../wait-on/index.types.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import { readReleases, takeReleaseToRead } from "./read.ts";
import { contextOf, FILE, gitHolding, idle, queueOf, REPO, START, url, waitingOn } from "./release-fixture.test.support.ts";
import type { ReadMark } from "./release-fixture.test.support.types.ts";
import { takeBackFiles } from "./take-back.ts";

const blocked = (entries: readonly Entry[]) => overlapWait(entries[1], entries)?.path ?? null;
const markOf = (file: string) => JSON.parse(readFileSync(file, "utf8")) as ReadMark;
const BLOB = "a".repeat(40);
const DUE = ["A11-1"];
const dueOf = (context: Parameters<typeof takeReleaseToRead>[0]) => takeReleaseToRead(context).map(({ ticket }) => ticket.key);
const failingStatus: Git = (cwd, arguments_) => (arguments_[0] === "status" ? Promise.reject(new Error("fatal: not a work tree\nmore")) : gitHolding()(cwd, arguments_));
/** The runs due to be read where `holder` is the first run. */
const reads = (holder: Partial<Entry>) => dueOf(contextOf(queueOf(holder), gitHolding()).context);
/** Read every run of `pool` that is due. */
const readDue = async (pool: ReturnType<typeof contextOf>) => { await readReleases(pool.context, takeReleaseToRead(pool.context)); };
const openPulls = [{ repo: REPO, url: url(283) }, { repo: REPO, url: url(290) }];
const mergedEarlier = { steps: [{ step: 1, of: 2, prs: [url(283)] }] as unknown as Entry["steps"] };
const paired = idle({ paths: [FILE, "plugin:src/x.ts"] });

test("HEY-595: an unmerged change to the file keeps the hold, and only an unmerged one", async () => {
  const pool = contextOf(queueOf(idle()), gitHolding({ changed: { "src/own-nvda/session.ts": BLOB } }));
  await readDue(pool);
  assert.equal(blocked(pool.context.store.get().entries), "src/own-nvda/session.ts");
  assert.deepEqual(pool.entry().fileRelease?.released, []);
});

test("HEY-595: the claim shrinks to the unmerged files, and a released folder keeps out the unmerged file in it", async () => {
  const folder = `${REPO}:src/own-nvda/`;
  const pool = contextOf(queueOf(idle({ paths: [folder] })), gitHolding({ changed: { "src/own-nvda/other.ts": BLOB } }));
  await readDue(pool);
  assert.equal(blocked(pool.context.store.get().entries), null, "the file of the folder it did not change is free");
  assert.deepEqual(markOf(pool.markFile), { ...markOf(pool.markFile), paths: [{ path: folder }], except: [`${REPO}:src/own-nvda/other.ts`] });
});

test("HEY-595: the mark is on disk before the tree is read", async () => {
  let marked: string[] | undefined;
  const git: Git = (cwd, arguments_) => {
    if (arguments_[0] === "status") marked = markOf(pool.markFile).paths.map(({ path }) => path);
    return gitHolding()(cwd, arguments_);
  };
  const pool = contextOf(queueOf(idle()), git);
  await readDue(pool);
  assert.deepEqual(marked, [FILE]);
});

test("HEY-595: a failed or late read keeps the hold, says why once, and marks nothing", async () => {
  const pool = contextOf(queueOf(idle()), failingStatus);
  await readDue(pool);
  assert.equal(blocked(pool.context.store.get().entries), "src/own-nvda/session.ts");
  assert.equal(pool.entry().fileRelease?.why, "fatal: not a work tree");
  assert.deepEqual(markOf(pool.markFile).paths, []);
});

test("HEY-595: a read that fails after a release leaves the release standing", async () => {
  let isBroken = false;
  const git: Git = (cwd, arguments_) => (isBroken ? Promise.reject(new Error("gone")) : gitHolding()(cwd, arguments_));
  const pool = contextOf(queueOf(idle()), git);
  await readDue(pool);
  isBroken = true;
  await readReleases(pool.context, [pool.entry()]);
  assert.deepEqual(pool.entry().fileRelease?.released, [FILE]);
  assert.deepEqual(markOf(pool.markFile).paths, [{ path: FILE }]);
});

test("HEY-595: a claimed repository with no worktree, and an unread open pull request with nothing else unmerged, keep the hold", async () => {
  const elsewhere = contextOf(queueOf(paired), gitHolding());
  await readDue(elsewhere);
  assert.deepEqual(elsewhere.entry().fileRelease?.released, [FILE]);
  assert.deepEqual(elsewhere.entry().fileRelease?.unmerged, ["plugin:src/x.ts"]);
  const open = contextOf(queueOf(idle({ opened: openPulls })), gitHolding());
  await readDue(open);
  assert.equal(open.entry().fileRelease?.released, undefined);
  assert.equal(blocked(open.context.store.get().entries), "src/own-nvda/session.ts");
});

test("HEY-595: a run is read only when it is idle on outside work, has merged a pull request of its step and blocks a queued run", () => {
  assert.deepEqual(reads(idle()), DUE);
  assert.deepEqual(reads(idle({ pullStates: {} })), [], "nothing merged");
  assert.deepEqual(reads(idle(mergedEarlier)), [], "merged by an earlier step");
  assert.deepEqual(reads(idle({ working: { reason: "busy", at: START } })), [], "at work");
  assert.deepEqual(reads(idle({ paths: [`${REPO}:src/elsewhere.ts`] })), [], "blocks nobody");
});

const JOB = { kind: "fleetJob", id: "fj-1" } as const;
const TICKET = { kind: "ticket", key: "A11-9", until: "done" } as const;
const OWN_WAITS: readonly (readonly Wait[])[] = [[{ kind: "pullRequest", url: url(1), until: "merged" }], [TICKET], [{ kind: "file", path: FILE }], [JOB, TICKET], []];

for (const waits of OWN_WAITS) {
  test(`HEY-595: a run that waits on ${waits.map(({ kind }) => kind).join(" and ") || "its own shell"} gives up nothing`, async () => {
    const waiting = idle(waitingOn(waits));
    const pool = contextOf(queueOf(waiting), gitHolding());
    await readDue(pool);
    assert.equal(pool.entry().fileRelease?.released, undefined);
    assert.equal(blocked(pool.context.store.get().entries), "src/own-nvda/session.ts");
  });
}

test("HEY-595: no tick reads a worktree: a read once, then again only after five minutes of blocking, or when a pull request's state changes", async () => {
  const pool = contextOf(queueOf(idle()), gitHolding({ changed: { "src/own-nvda/session.ts": BLOB } }));
  await readDue(pool);
  const made = pool.calls.length;
  for (let tick = 1; tick <= 20; tick += 1) {
    pool.setNow(START + tick * 1000);
    assert.deepEqual(dueOf(pool.context), []);
  }
  assert.equal(pool.calls.length, made, "no git call in 20 ticks");
  pool.setNow(START + 5 * 60_000);
  assert.deepEqual(dueOf(pool.context), DUE, "still blocking after five minutes");
  pool.setNow(START);
  pool.change({ pullStates: { [url(283)]: "merged", [url(284)]: "merged" } });
  assert.deepEqual(dueOf(pool.context), DUE, "a pull request merged");
  pool.change({ paths: [`${REPO}:src/elsewhere.ts`] }, "A11-2");
  pool.change({ pullStates: { [url(283)]: "merged" } });
  pool.setNow(START + 60 * 60_000);
  assert.deepEqual(dueOf(pool.context), [], "nobody waiting");
});

test("HEY-595: a run that woke while it was read releases nothing", async () => {
  const git: Git = (cwd, arguments_) => {
    if (arguments_[0] === "status") pool.change({ working: { reason: "captures", at: START - 100 } });
    return gitHolding()(cwd, arguments_);
  };
  const pool = contextOf(queueOf(idle()), git);
  await readDue(pool);
  assert.equal(pool.entry().fileRelease?.released, undefined);
  takeBackFiles(pool.context);
  assert.equal(pool.entry().fileRelease, undefined);
  assert.deepEqual(markOf(pool.markFile).paths, []);
});

test("HEY-595: a run whose wait was not yet declared when the read began gives nothing up, and is read again once it is", async () => {
  const unmarked = { working: { reason: "captures", at: START - 100, idleSince: START - 50 } };
  const git: Git = (cwd, arguments_) => {
    if (arguments_[0] === "status") pool.change(waitingOn([{ kind: "fleetJob", id: "fj-1" }]));
    return gitHolding()(cwd, arguments_);
  };
  const pool = contextOf(queueOf(idle(unmarked)), git);
  await readDue(pool);
  assert.equal(pool.entry().fileRelease?.released, undefined);
  assert.deepEqual(dueOf(pool.context), DUE);
});

test("HEY-595: a board stopped during a read leaves a mark that the woken run's next pass clears", async () => {
  let marked: Entry | undefined;
  const git: Git = (cwd, arguments_) => {
    if (arguments_[0] === "status") marked = pool.entry();
    return gitHolding()(cwd, arguments_);
  };
  const pool = contextOf(queueOf(idle()), git);
  await readDue(pool);
  pool.change({ fileRelease: marked?.fileRelease, working: { reason: "captures", at: START - 100 } });
  takeBackFiles(pool.context);
  assert.equal(pool.entry().fileRelease, undefined);
  assert.deepEqual(markOf(pool.markFile).paths, []);
});
