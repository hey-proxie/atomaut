/** HEY-483: a command `budget run` started that ends with 137 is always told something, and a rise of its slice's `oom` count reaches the line and the board */
import assert from "node:assert/strict";
import { test } from "node:test";
import { main } from "./budget-command.ts";
import { command, GB } from "./budget-command.test.support.ts";
import type { CommandDependencies } from "./index.types.ts";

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

test("HEY-483: a rise of the slice's oom count while the command ran reaches the line and the board", async () => {
  const shown = `LoadState=loaded\nActiveState=failed\nResult=oom-kill\nMemoryPeak=[not set]\nMemoryMax=${4 * GB}\n`;
  const made = await command({ exit: 137, systemctl: async (commandArguments) => (commandArguments[0] === "show" ? shown : "") });
  let count = 5;
  const run: CommandDependencies["run"] = async (argv, environment) => {
    count += 1;
    return made.deps.run(argv, environment);
  };
  const stops: unknown[] = [];
  const connect: CommandDependencies["connect"] = async () => {
    const client = await made.deps.connect();
    return { ...client, stopped: async (stop) => { stops.push([stop.peakBytes, stop.capBytes]); return client.stopped(stop); } };
  };
  await main(["run", "--name=probe", "--jobs=2", "--memory=2G", "--", "make"], { ...made.deps, run, connect, sliceMemoryEvents: () => `oom ${count}\n` });
  assert.match(made.err.at(-1)!, /^budget: probe was stopped: it grew past 4\.0 GB /);
  assert.deepEqual(stops, [[4 * GB, 4 * GB]]);
});
