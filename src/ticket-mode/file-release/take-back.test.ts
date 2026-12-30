/** module: a woken run takes its files back, and no two runs hold one (HEY-595). */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { test } from "node:test";

import { overlapWait } from "../board-view/file-holds/overlap-hold.ts";
import { holderClaimOf } from "../board-view/file-holds/overlap-hold/claims.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { wakePrompt } from "../wait-on/wait-prompt.ts";
import { holderOfFile } from "./holder.ts";
import { readReleases, takeReleaseToRead } from "./read.ts";
import { contextOf, FILE, gitHolding, idle, queueOf, START, url } from "./release-fixture.test.support.ts";
import type { ReadMark } from "./release-fixture.test.support.types.ts";
import { takeBackFiles } from "./take-back.ts";

async function released() {
  const pool = contextOf(queueOf(idle()), gitHolding());
  await readReleases(pool.context, takeReleaseToRead(pool.context));
  return pool;
}

const woke = { reason: "captures", at: START - 100, idleSince: START - 50, waits: [{ kind: "fleetJob", id: "fj-1" }] as const, woke: { at: START, why: "finished" as const } };
const markOf = (file: string) => (JSON.parse(readFileSync(file, "utf8")) as ReadMark).paths;
const taken = { phase: "running" as const, opened: [{ repo: "a11ign", url: url(290) }] };
const out = [{ path: FILE, key: "A11-2", pull: "290" }];

test("HEY-595: a run still idle in its wait keeps its release", async () => {
  const pool = await released();
  takeBackFiles(pool.context);
  assert.deepEqual(pool.entry().fileRelease?.released, [FILE]);
});

test("HEY-595: a free path returns to the woken run, and its mark is cleared", async () => {
  const pool = await released();
  pool.change({ working: woke });
  takeBackFiles(pool.context);
  assert.equal(pool.entry().fileRelease, undefined);
  assert.deepEqual(holderClaimOf(pool.entry()).paths, [FILE]);
  assert.deepEqual(markOf(pool.markFile), []);
});

test("HEY-595: a path another run took stays out, named in the mark and the prompt, until that run lets go", async () => {
  const pool = await released();
  pool.change(taken, "A11-2");
  pool.change({ working: woke });
  takeBackFiles(pool.context);
  assert.deepEqual(pool.entry().fileRelease?.out, out);
  assert.deepEqual(holderClaimOf(pool.entry()).paths, [], "the file is one run's");
  assert.deepEqual(markOf(pool.markFile), out);
  assert.equal(holderOfFile([pool.entry()], FILE), "A11-2 #290");
  assert.match(wakePrompt(woke.woke, null, { deadline: START, held: pool.entry().fileRelease?.out }), /src\/own-nvda\/session\.ts is with A11-2 #290\. Do not edit them/);
  pool.change({ phase: "finished" }, "A11-2");
  takeBackFiles(pool.context);
  assert.deepEqual(pool.entry().fileRelease?.out, out, "an open pull request still holds it");
  pool.change({ pullStates: { [url(290)]: "merged" }, trackerState: "completed", paths: [] }, "A11-2");
  takeBackFiles(pool.context);
  assert.equal(pool.entry().fileRelease, undefined);
  assert.equal(holderOfFile([pool.entry()], FILE), null);
  assert.deepEqual(markOf(pool.markFile), []);
});

test("HEY-595: the path returns to the run before a queued ticket is offered it", async () => {
  const pool = await released();
  pool.change({ working: woke });
  takeBackFiles(pool.context);
  assert.deepEqual(nextStarts(pool.context.store.get(), { load: 0, cores: 4 }), []);
  assert.equal(overlapWait(pool.entry("A11-2"), pool.context.store.get().entries)?.key, "A11-1");
});

test("HEY-595: a run that ended has neither record nor mark", async () => {
  const pool = await released();
  pool.change({ phase: "finished" });
  takeBackFiles(pool.context);
  assert.equal(pool.entry().fileRelease, undefined);
  assert.deepEqual(markOf(pool.markFile), []);
});

test("HEY-595: a run idle again is read again, and its taken path stays out until then", async () => {
  const pool = await released();
  pool.change(taken, "A11-2");
  pool.change({ working: woke });
  takeBackFiles(pool.context);
  pool.change({ working: { reason: "more", at: START, idleSince: START + 1, waiting: true, waits: [{ kind: "session", ask: "x" }] } });
  takeBackFiles(pool.context);
  assert.deepEqual(pool.entry().fileRelease?.out, out);
  await readReleases(pool.context, [pool.entry()]);
  assert.deepEqual(pool.entry().fileRelease?.released, [FILE]);
  assert.equal(pool.entry().fileRelease?.out, undefined);
});

for (const [claim, unmerged] of [["a11ign:src/own-nvda/", {}], ["a11ign:", {}], ["a11ign:src/own-nvda/", { changed: { "src/own-nvda/mine.ts": "a".repeat(40) } }]] as const) {
  test(`HEY-595: a file another run took inside a released ${claim} stays out, the run's own unmerged one not (${JSON.stringify(unmerged)})`, async () => {
    const pool = contextOf(queueOf(idle({ paths: [claim] })), gitHolding(unmerged));
    await readReleases(pool.context, takeReleaseToRead(pool.context));
    pool.change(taken, "A11-2");
    pool.change({ working: woke });
    takeBackFiles(pool.context);
    assert.deepEqual(pool.entry().fileRelease?.out, out);
    const mark = JSON.parse(readFileSync(pool.markFile, "utf8")) as ReadMark;
    assert.deepEqual(mark.paths, out);
    assert.deepEqual(mark.except, pool.entry().fileRelease?.unmerged);
  });
}

test("HEY-595: a run whose whole repository another now claims keeps only its unmerged files", async () => {
  const pool = contextOf(queueOf(idle({ paths: [], projectRepo: "a11ign" })), gitHolding({ changed: { "src/mine.ts": "a".repeat(40) } }));
  pool.change({ pullFiles: {} });
  pool.change({ fileRelease: { at: 0, idleSince: 0, readAt: 0, seen: "", unmerged: ["a11ign:src/mine.ts"], out: [{ path: "a11ign:", key: "A11-2" }] } });
  assert.deepEqual(holderClaimOf(pool.entry()), { paths: ["a11ign:src/mine.ts"], repoWide: null });
  assert.equal(holderOfFile([pool.entry()], FILE), "A11-2", "a file of a repository another run holds is with that run");
});

test("HEY-595: a mark that cannot be written is said, and the record is settled all the same", async () => {
  const pool = await released();
  rmSync(pool.markFile);
  mkdirSync(pool.markFile);
  pool.change({ working: woke });
  takeBackFiles(pool.context);
  assert.equal(pool.entry().fileRelease, undefined);
});
