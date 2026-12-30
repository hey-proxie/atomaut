/** HEY-560: the scope of a test run sized by its workers is held to what it booked */
import assert from "node:assert/strict";
import { test } from "node:test";

import { commandKey, withPeak } from "../host-pressure/resource-use/peaks.ts";
import { command, GB } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";

test("HEY-560: MemoryMax of a test run with a history is its booking, with no headroom", async () => {
  const { deps, ran, err, world } = await command();
  world.peaks = withPeak({}, commandKey("sw"), { memoryBytes: 5 * GB, cores: 1, at: 0, jobs: 1 });
  assert.equal(await main(["run", "--name=sw", "--wide", "--jobs=1", "--", "make"], deps), 0);
  assert.ok(ran[0].argv.includes(`MemoryMax=${6 * GB}`), ran[0].argv.join(" "));
  assert.match(err.join("\n"), /6\.0 GB for sw \(stopped past what it booked\)/);
});

test("HEY-560: a run that names its memory is not told it is stopped past what it booked", async () => {
  const { deps, err } = await command();
  assert.equal(await main(["run", "--name=sw", "--memory=4G", "--jobs=1", "--", "make"], deps), 0);
  assert.doesNotMatch(err.join("\n"), /what it booked/);
});

test("HEY-560: a test run stopped at its limit is told it grew past what it booked", async () => {
  const unit = `ActiveState=failed\nResult=oom-kill\nMemoryPeak=${6 * GB}\nMemoryMax=${6 * GB}\n`;
  const { deps, err, world } = await command({ exit: 137, systemctl: async (commandArguments) => (commandArguments[0] === "show" ? unit : "") });
  world.peaks = withPeak({}, commandKey("sw"), { memoryBytes: 5 * GB, cores: 1, at: 0, jobs: 1 });
  assert.equal(await main(["run", "--name=sw", "--wide", "--jobs=1", "--", "make"], deps), 137);
  assert.match(err.at(-1) ?? "", /what it booked/);
});

test("HEY-560: a stopped run that is no test run is told its next try is stopped past its headroom", async () => {
  const unit = `ActiveState=failed\nResult=oom-kill\nMemoryPeak=${3 * GB}\nMemoryMax=${3 * GB}\n`;
  const { deps, err } = await command({ exit: 137, systemctl: async (commandArguments) => (commandArguments[0] === "show" ? unit : "") });
  assert.equal(await main(["run", "--name=sw-make", "--jobs=1", "--", "make"], deps), 137);
  assert.match(err.at(-1) ?? "", /given 3\.6 GB and stopped past 5\.6 GB/);
});
