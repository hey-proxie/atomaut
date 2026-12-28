import assert from "node:assert/strict";
import { test } from "node:test";

import { poolFixture } from "../pool/pool-fixture.ts";
import type { RestoreStep, StepRun } from "./pool-watch-herdr-listing.types.ts";

/** What the process wrote to stderr while `run` ran. */
async function stderrDuring(run: StepRun): Promise<string> {
  const said: string[] = [];
  await runThenRestore(run, captureStderr(said));
  return said.join("");
}

async function runThenRestore(run: StepRun, restore: RestoreStep): Promise<void> {
  try {
    await run();
  } finally {
    restore();
  }
}

function captureStderr(said: string[]): RestoreStep {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((line: string) => { said.push(line); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

/**
 * An `execFile` failure as the asynchronous herdr rejects it: the command on the first line of its message, then what herdr printed on stderr.
 * @param printed what herdr printed on stderr
 */
const refusal = (printed: string): Error => new Error(`Command failed: herdr --session tickets workspace list\n${printed}\n`);

test("A11-282: a herdr that refuses the tick's listing leaves its refusal on stderr, as the synchronous listing did, and the pass goes on", async () => {
  let printed = "the herdr server is not running";
  const fixture = poolFixture({ keys: ["NBF-1"] });
  const pool = fixture.restart({ herdr: () => { throw refusal(printed); } });
  const said = await stderrDuring(() => pool.tick());
  assert.match(said, /the herdr server is not running/);
  printed = "agent_not_found: no such agent";
  assert.equal(await stderrDuring(() => pool.tick()), "", "an answer that says a seat is gone is not journalled on every pass");
});
