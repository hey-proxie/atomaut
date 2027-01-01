/** HEY-560: the scope of a test run sized by its workers is held to what it booked */
import assert from "node:assert/strict";
import { test } from "node:test";

import { commandKey, withPeak } from "../host-pressure/resource-use/peaks.ts";
import { MEMORY_ENV } from "./budget-arguments.ts";
import { command, GB, serveOn } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";
import { madeUpDesk, until } from "./desk.test.support.ts";
import type { CommandDependencies } from "./index.types.ts";
import { serveJobserver } from "./socket.ts";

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

/** The history of `sw` that books it 3.1 GB and limits it at 5.3 GB. */
const checkPeaks = () => ({ "cmd:sw": [2.6, 2.6, 4.4].map((gigabytes) => ({ memoryBytes: gigabytes * GB, cores: 1, at: 0, jobs: 1 })) });
const LIMIT = String(Math.ceil(4.4 * GB * 1.2));
const RUN = ["run", "--name=sw", "--wide", "--jobs=1", "--", "make"];

test("HEY-658: a test run booked under its limit has that limit as its MemoryMax and its budget, and is told so", async () => {
  const { deps, ran, err, world, desk } = await command();
  world.peaks = checkPeaks();
  const run: CommandDependencies["run"] = async (argv, environment) => {
    assert.equal(Math.round((desk.leases()[0].memoryBytes / GB) * 10), 31);
    return deps.run(argv, environment);
  };
  assert.equal(await main(RUN, { ...deps, run }), 0);
  assert.ok(ran[0].argv.includes(`MemoryMax=${LIMIT}`), ran[0].argv.join(" "));
  assert.equal(ran[0].env[MEMORY_ENV], LIMIT);
  assert.match(err.join("\n"), /3\.1 GB for sw \(no --memory named: may use 5\.3 GB, stopped past 5\.3 GB; what it does not use goes back\)/);
});

test("HEY-658: a test run booked under its limit and stopped at it is told its limit and what it booked", async () => {
  const unit = `ActiveState=failed\nResult=oom-kill\nMemoryPeak=${LIMIT}\nMemoryMax=${LIMIT}\n`;
  const { deps, err, world } = await command({ exit: 137, systemctl: async (commandArguments) => (commandArguments[0] === "show" ? unit : "") });
  world.peaks = checkPeaks();
  assert.equal(await main(RUN, deps), 137);
  assert.match(err.at(-1) ?? "", /it grew past 5\.3 GB, its limit \(3\.1 GB booked\)\./);
});

test("HEY-658: a board that restarts takes a check on with the booking, limit and hold it had", async () => {
  const { deps, desk, path, world } = await command({ served: false });
  world.peaks = checkPeaks();
  const first = await serveJobserver(path, desk);
  const next = madeUpDesk();
  const run: CommandDependencies["run"] = async () => {
    await first.close();
    await serveOn(path, next);
    await until(() => next.desk.leases().length === 1);
    const [{ memoryBytes, allowedBytes, startBytes }] = next.desk.leases();
    assert.deepEqual([Math.round((memoryBytes / GB) * 10), String(allowedBytes), String(startBytes)], [31, LIMIT, LIMIT]);
    return 0;
  };
  assert.equal(await main(RUN, { ...deps, run, pause: () => new Promise((done) => setTimeout(done, 1)) }), 0);
});
