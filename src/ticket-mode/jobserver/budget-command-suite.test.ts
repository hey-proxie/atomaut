/** HEY-552: `budget run --suite` asks as a suite, wide, and says when it first asked */
import assert from "node:assert/strict";
import { test } from "node:test";

import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import { command } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";
import type { Ask } from "./index.types.ts";

/** What the desk is asked by `budget run` with `flags` of a script. */
async function askedBy(flags: readonly string[]): Promise<Ask | undefined> {
  const made = await command();
  const acquire = made.desk.acquire.bind(made.desk);
  let seen: Ask | undefined;
  made.desk.acquire = (ask, reply) => {
    seen = ask;
    return acquire(ask, reply);
  };
  await main(["run", "--name=suite", ...flags, "--", "sh", "suite.sh"], made.deps);
  return seen;
}

test("HEY-552: --suite asks as a suite, wide, with when it first asked", async () => {
  const ask = await askedBy(["--suite"]);
  assert.deepEqual([ask!.suite, ask!.wide, Number.isFinite(ask!.askedAt)], [true, true, true]);
});

test("HEY-552: a run without --suite asks for no suite, a test run included", async () => {
  const ask = await askedBy(["--wide"]);
  assert.deepEqual([ask!.suite, ask!.askedAt], [undefined, undefined]);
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
  const made = await command({ env: { [RUN_UNIT_ENV]: "" } });
  const acquire = made.desk.acquire.bind(made.desk);
  let seen: Ask | undefined;
  made.desk.acquire = (ask, reply) => {
    seen = ask;
    return acquire(ask, reply);
  };
  await main(["run", "--name=suite", "--suite", "--", "sh", "suite.sh"], made.deps);
  assert.equal(seen!.wide, true);
});
