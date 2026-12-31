/** HEY-483: a command `budget run` started that ends with 137 is always told something, and a rise of its slice's `oom` count reaches the line and the board */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { command, GB } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";
import { UNIT_A } from "./desk.test.support.ts";
import type { CommandDependencies } from "./index.types.ts";
import { sliceOf } from "./leased-command/command-cap.ts";
import { liveDependencies } from "./live-dependencies.ts";

const SCOPE = `${UNIT_A}-cmd-771.scope`;
const NO_PEAK = `LoadState=loaded\nActiveState=failed\nResult=oom-kill\nMemoryPeak=[not set]\nMemoryMax=${4 * GB}\n`;
const NAMED_NEXT = "The next try without --memory is given 3.0 GB and stopped past 5.0 GB; a --memory you name is kept as it is";
const READ_RESULT = `show ${SCOPE} --property=Result`;
const RUN = ["run", "--name=probe", "--", "make"];
const UNCAPPED_LINE = "budget: probe was killed (exit code 137), and why is not known: it ran without a memory cap";

/** Assert that a command held as `scoping` allows is told it ran uncapped after a 137, and nothing after an exit of 1. */
async function assertToldUncapped(scoping: CommandDependencies["canScope"]): Promise<void> {
  const killed = await command({ exit: 137 });
  assert.equal(await main(RUN, { ...killed.deps, canScope: scoping }), 137);
  assert.equal(killed.err.at(-1), UNCAPPED_LINE);
  const failed = await command({ exit: 1 });
  assert.equal(await main(RUN, { ...failed.deps, canScope: scoping }), 1);
  assert.ok(failed.err.every((said) => !said.includes("was killed")), failed.err.join("\n"));
}

test("HEY-483: a 137 with no scope, or with a scope that has no cap, is told it ran without one, and any other exit code adds nothing", async () => {
  await assertToldUncapped(async () => false);
  await assertToldUncapped(async (properties) => properties.length === 0);
});

/** Assert that a stop with no peak, the slice showing `events`, says the count could not be read and tells the board nothing. */
async function assertNoRiseKnown(events: readonly (string | null)[]): Promise<void> {
  const { said, stops } = await stoppedWithNoPeak(events);
  assert.match(said, /its peak memory and its slice's oom count could not be read/);
  assert.deepEqual(stops, []);
}

/** Run a command given 2 GB, as `flags` say of `program`, whose scope was stopped with no peak kept, its slice showing `events` at each read in turn; answers the last line, what the board was told and the scopes asked about. */
async function stoppedWithNoPeak(events: readonly (string | null)[], flags: readonly string[] = [], program: readonly string[] = ["make"]) {
  const shownScopes = new Set<string>();
  const made = await command({ exit: 137, systemctl: async ([verb, scope]) => {
    if (verb !== "show") return "";
    shownScopes.add(scope);
    return NO_PEAK;
  } });
  const stops: unknown[] = [];
  const connect: CommandDependencies["connect"] = async () => {
    const client = await made.deps.connect();
    return { ...client, stopped: async (stop) => {
      stops.push([stop.scope, stop.peakBytes, stop.capBytes]);
      return { ok: true, nextBytes: 3 * GB, isMost: false };
    } };
  };
  const left = [...events];
  await main(["run", "--name=probe", "--jobs=2", "--memory=2G", ...flags, "--", ...program], { ...made.deps, connect, sliceMemoryEvents: () => left.shift() ?? null });
  return { said: present(made.err.at(-1), "the last line of the error output"), stops, shownScopes: [...shownScopes] };
}

test("HEY-483: a rise of the slice's oom count while the command ran reaches the line and the board, for the command's own scope and lease", async () => {
  const { said, stops, shownScopes } = await stoppedWithNoPeak(["oom 5\n", "oom 6\n"]);
  assert.equal(said, `budget: probe was stopped: it grew past 4.0 GB (2.0 GB leased and 2.0 GB of headroom). ${NAMED_NEXT}`);
  assert.deepEqual(stops, [[SCOPE, 4 * GB, 4 * GB]]);
  assert.deepEqual(shownScopes, [SCOPE]);
});

test("HEY-483: an elastic command stopped with no peak kept is told its cap without a lease figure", async () => {
  const { said } = await stoppedWithNoPeak(["oom 5\n", "oom 6\n"], ["--elastic"]);
  assert.equal(said, `budget: probe was stopped: it grew past 4.0 GB, its lease and headroom. ${NAMED_NEXT}`);
});

test("HEY-483: an oom count that did not rise while the command ran is the host out of memory", async () => {
  const { said, stops } = await stoppedWithNoPeak(["oom 5\n", "oom 5\n"]);
  assert.equal(said, "budget: probe was stopped by the kernel: the host was out of memory (systemd kept no peak for it)");
  assert.deepEqual(stops, []);
});

test("HEY-483: an oom count that could not be read before or after the command is not taken for a rise", async () => {
  await assertNoRiseKnown([null, "oom 5\n"]);
  await assertNoRiseKnown(["oom 5\n", null]);
});

test("HEY-483: a command that SIGTERM ended after a memory kill in its scope answers 137 and is told why", async () => {
  const { code, said, asked } = await endedWith(143, "oom-kill");
  assert.equal(code, 137);
  assert.match(said, /^budget: probe was stopped: it grew past 4\.0 GB /);
  assert.deepEqual([asked[0], asked.at(-1)], [READ_RESULT, `reset-failed ${SCOPE}`]);
});

test("HEY-483: a command that SIGTERM ended for anything else keeps 143 and is told nothing", async () => {
  for (const result of ["success", null]) await assertStaysTerminated(result);
});

test("HEY-483: an exit other than 137 or 143 is not read for a memory kill", async () => {
  const { code, asked } = await endedWith(1, "oom-kill");
  assert.deepEqual([code, asked], [1, []]);
});

test("HEY-483: a 143 with no scope stays one, and no scope is asked about", async () => {
  const { code, asked } = await endedWith(143, "oom-kill", async () => false);
  assert.deepEqual([code, asked], [143, []]);
});

test("HEY-483: a 143 after a memory kill in a scope with no cap answers 137, says so and forgets the scope", async () => {
  const { code, said, asked } = await endedWith(143, "oom-kill", async (properties) => properties.length === 0);
  assert.equal(code, 137);
  assert.equal(said, "budget: probe was killed for memory (exit code 137), and it ran without a memory cap");
  assert.deepEqual(asked, [READ_RESULT, `reset-failed ${SCOPE}`]);
});

/** Assert that a 143 whose scope shows `result` stays one, with no line about a kill. */
async function assertStaysTerminated(result: string | null): Promise<void> {
  const { code, said, asked } = await endedWith(143, result);
  assert.deepEqual([code, asked], [143, [READ_RESULT]]);
  assert.ok(!said.includes("exit code") && !said.includes("was stopped"), said);
}

const ownSlice = sliceOf(liveDependencies().cgroup());

test("HEY-483: the live read of the slice's memory events has its oom line", { skip: ownSlice === null && "this process is in no slice" }, () => {
  const live = liveDependencies();
  assert.ok(hasFeatures(live, "sliceMemoryEvents"));
  assert.match(present(live.sliceMemoryEvents(), "the live memory events of the slice"), /^oom \d+$/m);
});

/** A command that ends with `exit`, its scope showing `result` or not readable without one, held as `scoping` allows: its exit code, what it said and what was asked of systemd. */
async function endedWith(exit: number, result: string | null, scoping?: CommandDependencies["canScope"]) {
  const asked: string[] = [];
  const made = await command({ exit, systemctl: async (commandArguments) => {
    asked.push(commandArguments.join(" "));
    if (result === null) throw new Error("no bus");
    return `LoadState=loaded\nActiveState=failed\nResult=${result}\nMemoryPeak=${4 * GB}\nMemoryMax=${4 * GB}\n`;
  } });
  const code = await main(RUN, { ...made.deps, ...(scoping !== undefined && { canScope: scoping }) });
  return { code, said: present(made.err.at(-1), "the last line of the error output"), asked };
}

test("HEY-618: a check:changed stopped at a --memory it named is told its next try is given no less than the least it names", async () => {
  const { said } = await stoppedWithNoPeak(["oom 5\n", "oom 6\n"], [], ["pnpm", "run", "check:changed"]);
  assert.match(said, /The next try without --memory is given 5\.0 GB/);
});
