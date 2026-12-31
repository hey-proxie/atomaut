/** HEY-610: what `budget run` tells a reviewer of a command with no scope of its own, and how it starts it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { command, GB } from "../jobserver/budget-command.test.support.ts";
import { main } from "../jobserver/budget-command.ts";
import type { CommandDependencies } from "../jobserver/index.types.ts";
import { liveDependencies } from "../jobserver/live-dependencies.ts";
import { capBytesOf, memoryKillsOf } from "./review-stop.ts";

const REVIEW = "agent-org-run-reviewer_3173";
const events = (oom: number, killed: number): string => `low 0\nhigh 0\nmax 4\noom ${oom}\noom_kill ${killed}\noom_group_kill 0\n`;

/** A command of a review that ended with `exit` while one was killed answers 137 and is told of the cap. */
async function assertStopped(exit: number): Promise<void> {
  const { code, said } = await ran({ exit });
  assert.equal(code, 137);
  assert.equal(said.at(-1), "budget: lint was stopped for memory (exit code 137): this review is held to 8.0 GB, 2.0 GB of it for this command", String(exit));
}

/** Run a `budget run` of the unit `unit` with no scope, naming 2 GB, whose command ends with `exit` while its cgroup's kills go from the first of `kills` to the second, under `max`, with `over` in place of those dependencies; what it answered, said and started with. */
async function ran({ exit = 137, kills = [events(0, 0), events(1, 1)] as readonly (string | null)[], max = `${8 * GB}\n` as string | null, unit = REVIEW, over = {} as Partial<CommandDependencies> } = {}) {
  const made = await command({ exit, scopes: false, env: { ATOMAUT_RUN_UNIT: unit } });
  const left = [...kills];
  const scores: (number | undefined)[] = [];
  const ownCgroupFile = (file: string): string | null => (file === "memory.events" ? (left.shift() ?? null) : max);
  const run: CommandDependencies["run"] = (argv, environment, how) => {
    scores.push(how?.oomScore);
    return made.deps.run(argv, environment);
  };
  const code = await main(["run", "--name=lint", "--jobs=1", "--memory=2G", "--", "node", "scripts/lint.ts"], { ...made.deps, ownCgroupFile, run, ...over });
  return { code, said: made.err, scores };
}

test("HEY-610: a command of a review that outgrows its cap answers 137 and says what the review is held to and what of it is its lease's", async () => {
  for (const exit of [137, 1, 134]) await assertStopped(exit);
});

/** A command that ends with `exit` while its cgroup's kills go as `kills` say keeps that code and is told of no stop. */
async function assertNoStop(exit: number, kills: readonly (string | null)[]): Promise<void> {
  const { code, said } = await ran({ exit, kills });
  assert.equal(code, exit);
  assert.ok(said.every((line) => !line.includes("was stopped")), said.join("\n"));
}

test("HEY-610: a command that ends well, or whose output was lost, or in a review where nothing was killed, is told of no stop", async () => {
  await assertNoStop(0, [events(0, 0), events(1, 1)]);
  await assertNoStop(130, [events(0, 0), events(1, 1)]);
  await assertNoStop(1, [events(1, 1), events(1, 1)]);
  await assertNoStop(1, [null, events(1, 1)]);
  await assertNoStop(1, [events(0, 0), null]);
});

test("HEY-610: a 137 in a review where nothing was killed for memory is told that the cap did not do it", async () => {
  const { said } = await ran({ kills: [events(0, 0), events(0, 0)] });
  assert.equal(said.at(-1), "budget: lint was killed (exit code 137), and why is not known: the review's memory cap stopped nothing while it ran");
});

test("HEY-610: a kill at no limit of the review is the host out of memory", async () => {
  const { code, said } = await ran({ kills: [events(2, 0), events(2, 1)] });
  assert.equal(code, 137);
  assert.equal(said.at(-1), "budget: lint was stopped by the kernel (exit code 137): the host was out of memory");
});

test("HEY-610: with no lease of the board's, the stop names no lease", async () => {
  const { said } = await ran({ over: { connect: () => Promise.reject(new Error("no board")) } });
  assert.equal(said.at(-1), "budget: lint was stopped for memory (exit code 137): this review is held to 8.0 GB");
});

/** What a `budget run` that `given` describes said. */
async function lines(given: Parameters<typeof ran>[0]): Promise<string[]> {
  const { said } = await ran(given);
  return said;
}

test("HEY-610: in a capped review a command with no scope is said to be held by it, and in one with no cap, or in another run, to run uncapped", async () => {
  const capped = "budget: lint gets no scope here, so this review's memory cap holds it";
  const uncapped = "budget: lint gets no scope here, so it runs without a memory cap";
  const [inCapped, inUncapped, inOtherRun] = [await lines({ exit: 0 }), await lines({ exit: 0, max: "max\n" }), await lines({ exit: 0, unit: "agent-org-run-HEY_1" })];
  assert.ok(inCapped.includes(capped));
  assert.ok(inUncapped.includes(uncapped));
  assert.ok(inOtherRun.includes(uncapped));
});

test("HEY-610: a command of a run with no scope starts with the score 1000, and one in a scope or in no run keeps its own", async () => {
  await assertScore({ exit: 0 }, 1000);
  await assertScore({ exit: 0, unit: "agent-org-run-HEY_1" }, 1000);
  await assertScore({ exit: 0, unit: "" }, undefined);
  await assertScore({ exit: 0, over: { canScope: async () => true } }, undefined);
});

/** The command `given` describes starts with the score `score`. */
async function assertScore(given: Parameters<typeof ran>[0], score: number | undefined): Promise<void> {
  const { scores } = await ran(given);
  assert.deepEqual(scores, [score]);
}

test("HEY-610: a text with no counts, or a cap of none, is read as nothing", () => {
  assert.equal(memoryKillsOf(null), null);
  assert.equal(memoryKillsOf("oom 1\n"), null);
  assert.deepEqual(memoryKillsOf(events(3, 2)), { oom: 3, killed: 2 });
  assert.deepEqual([capBytesOf("max\n"), capBytesOf(null), capBytesOf(""), capBytesOf("42\n")], [null, null, null, 42]);
});

test("HEY-610: a cap that cannot be read once the command has ended names no stop", async () => {
  const caps = [`${8 * GB}\n`, `${8 * GB}\n`, null];
  const kills = [events(0, 0), events(1, 1)];
  const ownCgroupFile = (file: string): string | null => (file === "memory.events" ? (kills.shift() ?? null) : (caps.shift() ?? null));
  const { code, said } = await ran({ exit: 1, over: { ownCgroupFile } });
  assert.equal(code, 1);
  assert.ok(said.every((line) => !line.includes("was stopped")), said.join("\n"));
});

const ownGroup = liveDependencies().cgroup();

test("HEY-610: the live read of this process's cgroup gives a file's text, and null for one that is not there", { skip: ownGroup === null && "this process is in no cgroup" }, () => {
  const live = liveDependencies();
  assert.ok(hasFeatures(live, "ownCgroupFile"));
  assert.match(present(live.ownCgroupFile("cgroup.procs"), "the live list of this cgroup's processes"), /^\d+$/m);
  assert.equal(live.ownCgroupFile("no.such.file"), null);
});
