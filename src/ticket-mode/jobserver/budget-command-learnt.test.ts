/** HEY-467: `budget run` says what its command is, tells the board of a stop at the cap, and says what the next run is given */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { hostSample } from "../host-pressure/samples.test.support.ts";
import { MEMORY_ENV, SHARE_ENV } from "./budget-arguments.ts";
import { command, GB } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";
import type { CommandDependencies } from "./index.types.ts";

/** A command of one test that the kernel kills at `peak` of a 3 GB cap, on a host with one core to give. */
async function killed(peak: number) {
  const unit = `ActiveState=failed\nResult=oom-kill\nMemoryPeak=${peak}\nMemoryMax=${3 * GB}\n`;
  const made = await command({ exit: 137, systemctl: async (commandArguments) => (commandArguments[0] === "show" ? unit : "") });
  made.world.sample = hostSample({ cores: 4 });
  return made;
}

/** The command, which is no test suite: one would wait for its least cores (HEY-552). */
const SUITE = ["run", "--name=sw-full-test", "--", "make", "check"];

/** A test run that names two cores, on a host that has them: a suite that names none waits for its least cores (HEY-552). */
const TEST_RUN = ["run", "--name=sw-full-test", "--jobs=2", "--", "pnpm", "test"];

test("HEY-467: a command stopped at its 3 GB cap is told its next try is given 3.6 GB and stopped past it, and that run is", async () => {
  const { deps, err, ran, world } = await killed(3 * GB);
  world.sample = hostSample({ cores: 8 });
  assert.equal(await main(TEST_RUN, deps), 137);
  assert.match(present(err.at(-1), "the last error line of the run"), /grew past 3\.0 GB \(2\.0 GB leased and 1\.0 GB of headroom\)\. Run it again without --memory: the next try is given 3\.6 GB and stopped past 3\.6 GB\./);
  assert.equal(world.stopped.length, 1);
  await main(["run", "--name=another", "--jobs=2", "--", "pnpm", "test"], deps);
  assert.equal(ran[1].env[MEMORY_ENV], String(Math.ceil(3 * GB * 1.2)));
  assert.ok(ran[1].argv.includes(`MemoryMax=${Math.ceil(3 * GB * 1.2)}`), ran[1].argv.join(" "));
});

test("HEY-467: a kill below the cap raises nothing and logs nothing", async () => {
  const { deps, err, world } = await killed(2 * GB);
  await main(SUITE, deps);
  assert.match(present(err.at(-1), "the last error line of the run"), /the host was out of memory/);
  assert.deepEqual([world.peaks, world.stopped], [{}, []]);
});

test("HEY-467: a board of an earlier release gives the words with no figure", async () => {
  const { deps, err } = await killed(3 * GB);
  const connect: CommandDependencies["connect"] = async () => ({ ...(await deps.connect()), stopped: async () => ({ ok: false, reason: "no such op" }) });
  await main(SUITE, { ...deps, connect });
  assert.match(present(err.at(-1), "the last error line of the run"), /Find what grows, start fewer jobs, or name what it takes with --memory=<size>$/);
});

test("HEY-467: an elastic run tells its command what it is, for its share", async () => {
  const { deps, ran } = await command();
  await main(["run", "--elastic", "--name=replay", "--", "make"], deps);
  assert.match(JSON.parse(present(ran[0].env[SHARE_ENV], "the share variable of the first run")).command, /^\/work:\.:[0-9a-f]{16}$/);
});

test("HEY-467: a board that says the host can give no more is quoted", async () => {
  const { deps, err } = await killed(3 * GB);
  const connect: CommandDependencies["connect"] = async () => ({ ...(await deps.connect()), stopped: async () => ({ ok: true, nextBytes: 24 * GB, isMost: true }) });
  await main(SUITE, { ...deps, connect });
  assert.match(present(err.at(-1), "the last error line of the run"), /The host can give it no more than 24\.0 GB/);
});
