import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { testEach } from "../../../lib/test-each.ts";
import { boardLogOf } from "../../board-log/board-log-capture.ts";
import { paneFixture } from "../../fixtures/pane/pane-fixtures.ts";
import { herdrName } from "../../pool/pool.ts";
import { newPoolContext } from "../../pool/pool-context.ts";
import { poolFixture } from "../../pool/pool-fixture.ts";
import { publishDirectory } from "../../pool/pool-paths.ts";
import { MIN, movableReads, T0 } from "../../pool-resume/pool-resume-fixture.ts";
import { CARRY_ON_PROMPT } from "../../pool-resume/resume-prompt.ts";
import type { Queue, WriterRun } from "../../queue/queue-entries-and-outcomes.ts";
import { writerDirectory } from "../../ticket-source/ticket-paths.ts";
import { quickWatch } from "../quick-look.ts";
import type { Kind, OnRead, Refusing, Started } from "./board-run-menu.test.types.ts";

const MENU = paneFixture("resume-menu");
const IDLE_PANE = paneFixture("idle");
const PANE = "w9:p1";
const STOPPED = "it stopped without writing an outcome";
const KINDS: readonly Kind[] = ["quick", "grill", "verify", "migrate", "publish"];

const onBoard = (queue: Queue, { kind, waitingSince }: Started): Queue => {
  const live = { phase: "running" as const, queuedAt: T0, startedAt: T0, workspace: "w9", pane: PANE, seenWorking: true };
  if (kind === "publish") return { ...queue, publish: { ...live, id: "p1", keys: [], prs: [] } };
  const run: WriterRun = { ...live, id: "w1", request: "Show them", mode: kind, placement: "manual", form: { repo: "nbl-ui-netbox" }, tickets: [],
    ...(waitingSince !== undefined && { waiting: { question: "Which goal?", since: waitingSince } }) };
  return { ...queue, writers: [run] };
};

/** One running run of the `given` kind in pane `w9:p1`, showing the menu unless another screen is given, after the board's first pass has not yet run. */
function started(given: Started) {
  const clock = { now: T0 };
  const { held, reads, setHerdr } = movableReads();
  const made = poolFixture({ keys: [], now: () => clock.now, restartReads: reads });
  const name = herdrName(given.kind === "publish" ? "publish-p1" : "writer-w1");
  const directory = given.kind === "publish" ? publishDirectory(made.settings, "p1") : writerDirectory(made.settings, "w1");
  mkdirSync(directory, { recursive: true });
  made.store.set(onBoard(made.store.get(), given));
  made.herdr.screens.set(PANE, given.screen ?? MENU);
  made.status.set(name, given.status);
  const refusing: Refusing = { verb: null };
  const answer = made.herdr.run;
  const onRead: OnRead = { act: () => {} };
  const pool = made.restart({ restartReads: reads, herdr: (arguments_: string[]) => {
    if (arguments_[3] === refusing.verb) throw Object.assign(new Error("herdr exited 1"), { stderr: "no\n" });
    if (arguments_[3] === "read") onRead.act();
    return answer(arguments_);
  } });
  const run = () => (given.kind === "publish" ? present(made.store.get().publish, "the publish run of the board") : present(made.store.get().writers, "the list of writer runs on the board")[0]);
  const advance = async (ms: number): Promise<void> => {
    clock.now += ms;
    await pool.tick();
  };
  const see = async (status: string, screen: string = IDLE_PANE): Promise<void> => {
    made.status.set(name, status);
    made.herdr.screens.set(PANE, screen);
    await advance(30_000);
  };
  const sent = (verb: string): string[][] => made.herdr.calls.filter((arguments_) => arguments_[3] === verb).map((arguments_) => arguments_.slice(5));
  return { ...made, held, setHerdr, refusing, onRead, name, dir: directory, run, advance, see, keys: () => sent("send-keys"), prompts: () => sent("prompt").flat(), reads: () => sent("read").length };
}

testEach("HEY-481: a run on the resume menu gets one press of the summary and is not ended",
  KINDS.flatMap((kind) => ["blocked", "idle"].map((status) => ({ name: `a ${kind} run, herdr says ${status}`, kind, status }))), async ({ kind, status }) => {
    const made = started({ kind, status });
    const lines = await boardLogOf(async () => {
      await made.advance(30_000);
      await made.advance(15_000);
    });
    assert.deepEqual([made.keys(), made.prompts(), made.run().phase], [[["enter"]], [], "running"]);
    assert.equal(lines.filter((line) => line.includes(`board: ${made.name} pane ${PANE}: typed choice "Resume from summary`)).length, 1);
  });

testEach("HEY-481: after its summary a run is told once to carry on, and ends as stopped only if it stops again",
  KINDS.map((kind) => ({ name: `a ${kind} run`, kind })), async ({ kind }) => {
    const made = started({ kind, status: "idle" });
    await made.advance(30_000);
    await made.see("idle");
    assert.deepEqual([made.prompts(), made.run().phase], [[CARRY_ON_PROMPT], "running"]);
    await made.see("working");
    await made.see("done");
    assert.deepEqual(made.prompts(), [CARRY_ON_PROMPT]);
    assert.equal(made.run().failure, kind === "grill" ? undefined : STOPPED);
  });

test("HEY-481: a run working through its summary is not told anything, nor read", async () => {
  const made = started({ kind: "quick", status: "blocked" });
  await made.advance(30_000);
  const reads = made.reads();
  await made.see("working");
  assert.deepEqual([made.prompts(), made.reads(), made.run().phase], [[], reads, "running"]);
});

test("HEY-481: a grill run that was waiting for its person waits again after the summary, and is told nothing", async () => {
  const made = started({ kind: "grill", status: "idle", waitingSince: T0, screen: IDLE_PANE });
  await made.advance(30_000);
  assert.equal(made.reads(), 0, "a waiting run's pane is left unread");
  made.held.boot = "boot-2";
  await made.see("idle", MENU);
  assert.deepEqual(made.keys(), [["enter"]]);
  await made.see("working");
  await made.see("idle");
  assert.deepEqual([made.prompts(), made.run().phase], [[], "running"]);
  assert.notEqual((made.run() as WriterRun).waiting, undefined);
});

test("HEY-481: a waiting run is read for ten minutes after a herdr restart, and not after", async () => {
  const made = started({ kind: "grill", status: "idle", waitingSince: T0, screen: IDLE_PANE });
  await made.advance(30_000);
  made.setHerdr("2");
  await made.advance(30_000);
  await made.advance(10 * MIN - 1);
  assert.equal(made.reads(), 2);
  await made.advance(1);
  assert.equal(made.reads(), 2);
});

testEach("HEY-481: a menu the board could not answer is logged, and the run ends at its time limit",
  [{ name: "herdr refuses the keys", refuses: true }, { name: "the menu stays after the press", refuses: false }], async ({ refuses }) => {
    const made = started({ kind: "quick", status: "idle" });
    made.refusing.verb = refuses ? "send-keys" : null;
    const lines = await boardLogOf(async () => {
      for (const ms of [30_000, 61_000, 30_000, 30_000]) await made.advance(ms);
    });
    assert.equal(lines.filter((line) => line.includes(`${made.name}: its resume menu is still there`)).length, 1, lines.join(""));
    assert.equal(lines.some((line) => line.includes(`${made.name}: its resume menu could not be answered`)), refuses, lines.join(""));
    assert.equal(made.run().phase, "running");
    await made.advance(31 * MIN);
    assert.equal(made.run().failure, "it did not finish within 30 minutes");
  });

test("HEY-481: a carry-on line herdr refuses is sent on a later pass, and the run is not ended meanwhile", async () => {
  const made = started({ kind: "quick", status: "idle" });
  await made.advance(30_000);
  made.refusing.verb = "prompt";
  const lines = await boardLogOf(async () => {
    await made.see("idle");
    await made.see("idle");
  });
  assert.equal(lines.filter((line) => line.includes("could not be told to carry on")).length, 1, lines.join(""));
  assert.deepEqual([made.prompts(), made.run().phase], [[], "running"]);
  made.refusing.verb = null;
  const later = await boardLogOf(async () => {
    await made.see("idle");
  });
  assert.equal(later.filter((line) => line.includes(`${made.name} was told to carry on`)).length, 1, later.join(""));
  assert.deepEqual([made.prompts(), made.run().phase], [[CARRY_ON_PROMPT], "running"]);
});

test("HEY-481: a finished run restored onto the menu ends on its outcome, with no press", async () => {
  const made = started({ kind: "publish", status: "working" });
  await made.advance(30_000);
  made.held.boot = "boot-2";
  writeFileSync(join(made.dir, "outcome.json"), JSON.stringify({ kind: "published", links: ["https://example.invalid/1"] }));
  writeFileSync(join(made.dir, "published.json"), JSON.stringify({ links: ["https://example.invalid/1"] }));
  await made.see("idle", MENU);
  assert.deepEqual([made.keys(), made.run().phase, made.run().failure], [[], "finished", undefined]);
});

test("HEY-481: a waiting grill run that reads working before its menu shows is still told nothing", async () => {
  const made = started({ kind: "grill", status: "idle", waitingSince: T0, screen: IDLE_PANE });
  await made.advance(30_000);
  made.held.boot = "boot-2";
  await made.see("working");
  await made.see("blocked", MENU);
  await made.see("idle");
  assert.deepEqual([made.keys(), made.prompts()], [[["enter"]], []]);
  assert.notEqual((made.run() as WriterRun).waiting, undefined);
});

test("HEY-481: a waiting grill run first seen by a board started after a reboot is told nothing", async () => {
  const made = started({ kind: "grill", status: "idle", waitingSince: T0, screen: IDLE_PANE });
  await made.advance(30_000);
  made.held.boot = "boot-2";
  made.herdr.screens.set(PANE, MENU);
  const next = made.restart({});
  await next.tick();
  made.herdr.screens.set(PANE, IDLE_PANE);
  await next.tick();
  assert.deepEqual([made.keys(), made.prompts()], [[["enter"]], []]);
});

test("HEY-481: after the menu, a run whose pane cannot be read is held, and one herdr calls blocked is told nothing", async () => {
  const made = started({ kind: "quick", status: "idle" });
  await made.advance(30_000);
  await made.see("blocked");
  assert.deepEqual(made.prompts(), []);
  made.refusing.verb = "read";
  await made.see("done");
  assert.deepEqual([made.prompts(), made.run().phase], [[], "running"]);
});

test("HEY-481: the summary does not restart a waiting grill run's wait", async () => {
  const made = started({ kind: "grill", status: "blocked", waitingSince: T0 });
  await made.advance(30_000);
  await made.see("working");
  assert.equal((made.run() as WriterRun).waiting?.since, T0);
  await made.see("idle");
  await made.see("working");
  assert.equal((made.run() as WriterRun).waiting, undefined, "the person's answer still resumes it");
});

testEach("HEY-481: a run stopped while its pane is read is neither pressed nor told anything",
  [{ name: "a new-ticket run", kind: "quick" as const }, { name: "a publish run", kind: "publish" as const }], async ({ kind }) => {
    const made = started({ kind, status: "idle" });
    made.onRead.act = () => {
      const queue = made.store.get();
      made.store.set({ ...queue, writers: queue.writers?.map((run) => ({ ...run, phase: "finished" as const })), publish: queue.publish && { ...queue.publish, phase: "finished" } });
    };
    await made.advance(30_000);
    assert.deepEqual([made.keys(), made.prompts()], [[], []]);
  });

test("HEY-481: a carry-on line refused after an unanswered menu is still logged", async () => {
  const made = started({ kind: "quick", status: "idle" });
  const lines = await boardLogOf(async () => {
    await made.advance(30_000);
    await made.advance(61_000);
    made.refusing.verb = "prompt";
    await made.see("idle");
  });
  assert.equal(lines.filter((line) => line.includes("could not be told to carry on")).length, 1, lines.join(""));
});

test("HEY-481: a run with an outcome is told nothing after the menu, and ends on it", async () => {
  const made = started({ kind: "publish", status: "idle" });
  await made.advance(30_000);
  writeFileSync(join(made.dir, "outcome.json"), JSON.stringify({ kind: "published", links: ["https://example.invalid/1"] }));
  await made.see("idle");
  assert.deepEqual([made.prompts(), made.run().phase], [[], "finished"]);
});

testEach("HEY-481: a quick look reads no pane, presses nothing and marks no run as waiting",
  [{ name: "a grill run", kind: "grill" as const }, { name: "a publish run", kind: "publish" as const }], async ({ kind }) => {
    const made = started({ kind, status: "done" });
    await quickWatch(newPoolContext(made.store, made.deps({})));
    assert.deepEqual([made.reads(), made.keys(), (made.run() as Partial<WriterRun>).waiting], [0, [], undefined]);
  });
