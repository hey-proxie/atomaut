/** HEY-552: `budget run --suite` asks as a suite, wide, and says when it first asked */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { pressureOn } from "../../packaging/suite-slots/suite-board.test.support.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { waitersIn, WAITS_LOG } from "../../suite-slots/suite-slot-record.ts";
import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import { command } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";
import { liveDependencies } from "./budget-host.ts";
import { until } from "./desk.test.support.ts";
import type { Ask, EndWait } from "./index.types.ts";

/** What the desk is asked by `budget run` with `flags` of a script, in the `environment`. */
async function askedBy(flags: readonly string[], environment: Record<string, string> = {}): Promise<Ask> {
  const made = await command({ env: environment });
  const acquire = made.desk.acquire.bind(made.desk);
  let seen: Ask | undefined;
  made.desk.acquire = (ask, reply) => {
    seen = ask;
    return acquire(ask, reply);
  };
  await main(["run", "--name=suite", ...flags, "--", "sh", "suite.sh"], made.deps);
  return present(seen, "the ask of the run");
}

test("HEY-552: --suite asks as a suite, wide, with when it first asked", async () => {
  const ask = await askedBy(["--suite"]);
  assert.deepEqual([ask.suite, ask.wide, Number.isFinite(ask.askedAt)], [true, true, true]);
});

test("HEY-552: a run without --suite asks for no suite, a test run included", async () => {
  const ask = await askedBy(["--wide"]);
  assert.deepEqual([ask.suite, ask.askedAt], [undefined, undefined]);
});

/** Assert that `run --suite` with `flag` is a usage error. */
async function refusesWithSuite(flag: string): Promise<void> {
  const made = await command();
  assert.equal(await main(["run", "--name=suite", "--suite", flag, "--", "make"], made.deps), 2);
  assert.match(made.err.join("\n"), /--suite goes with neither --elastic nor --single/);
}

test("HEY-552: --suite with --single or --elastic, and acquire --suite, are usage errors", async () => {
  await Promise.all(["--single", "--elastic"].map(refusesWithSuite));
  const made = await command();
  assert.equal(await main(["acquire", "--name=suite", "--suite"], made.deps), 2);
  assert.match(made.err.join("\n"), /acquire takes no --suite/);
});

test("HEY-552: --help says --suite and what it is for", async () => {
  const made = await command();
  await main(["--help"], made.deps);
  assert.match(made.out.join("\n"), /--wide \| --suite\]/);
  assert.match(made.out.join("\n"), /--suite is for a test suite: it starts on 3 cores or more/);
});

test("HEY-552: a suite with no scope is still wide, so what it holds above its least is lent", async () => {
  const ask = await askedBy(["--suite"], { [RUN_UNIT_ENV]: "" });
  assert.equal(ask.wide, true);
});

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));

test("HEY-552: a test run named on the command line asks as a suite", async () => {
  const ask = await askedOf(["pnpm", "exec", "rstest", "run"]);
  assert.equal(ask.suite, true);
});

test("HEY-552: a run of a few named test files asks as no suite", async () => {
  const ask = await askedOf(["pnpm", "exec", "rstest", "run", "src/lib/attempt.test.ts"]);
  assert.equal(ask.suite, undefined);
});

/** What the desk is asked by `budget run` of `argv`, started in the repository. */
async function askedOf(argv: readonly string[]): Promise<Ask> {
  const made = await command();
  const acquire = made.desk.acquire.bind(made.desk);
  let seen: Ask | undefined;
  made.desk.acquire = (ask, reply) => {
    seen = ask;
    return acquire(ask, reply);
  };
  assert.equal(await main(["run", "--name=t", "--", ...argv], { ...made.deps, cwd: () => REPOSITORY }), 0);
  return present(seen, "the ask of the run");
}

test("HEY-552: a suite that is granted at once records no wait", async () => {
  const made = await command();
  const events: string[] = [];
  assert.equal(await main(["run", "--name=suite", "--suite", "--", "true"], { ...made.deps, suiteWait: recordingIn(events) }), 0);
  assert.deepEqual(events, []);
});

test("HEY-552: a suite's wait is recorded once the board says it waits, until it is served", async () => {
  const made = await command();
  const events: string[] = [];
  const pressure = pressureOn(made);
  pressure.block();
  const running = main(["run", "--name=suite", "--suite", "--", "true"], { ...made.deps, suiteWait: recordingIn(events) });
  await until(() => events.length > 0);
  assert.deepEqual(events, ["recorded"]);
  pressure.open();
  assert.equal(await running, 0);
  assert.deepEqual(events, ["recorded", "over"]);
});

/** A record of a suite's wait that notes in `events` when it is made and when it is over. */
const recordingIn = (events: string[]) => (): EndWait => {
  events.push("recorded");
  return () => void events.push("over");
};

test("HEY-552: the live record of a suite's wait is a `waiting-` record in the slot folder, and leaves a line in the log of waits", () => {
  const directory = temporaryDirectory("suite-wait-");
  const live = liveDependencies({ ATOMAUT_SUITE_SLOT_DIR: directory });
  assert.ok(hasFeatures(live, "suiteWait"));
  const over = live.suiteWait();
  assert.deepEqual(waitersIn(directory).map(({ pid }) => pid), [process.pid]);
  over();
  assert.deepEqual(waitersIn(directory), []);
  assert.match(readFileSync(join(directory, WAITS_LOG), "utf8"), /^\S+\t\d+\t[^\t]+\t\d+\t-\t/);
});
