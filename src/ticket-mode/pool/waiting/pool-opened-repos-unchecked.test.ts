import assert from "node:assert/strict";
import { test } from "node:test";

import type { OpenedPull } from "../../pull-reading/opened-record.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { programStandIns } from "../fixtures/program-stand-ins.test.support.ts";
import type { PoolContext } from "../pool-context.types.ts";
import type { LoggedBody } from "./index.types.ts";
import { watchableOpened } from "./pool-opened-repos.ts";

/**
 * This file never loads the reviewer's gate, so mapping a repository to a clone THROWS ("the gate is not loaded"): the case where the board cannot say which clone an address is in. It is its own file because the gate, once loaded by any
 * test of a file, stays loaded for the rest of it.
 */
const FIXTURE: OpenedPull = { repo: "x/nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/1" };

/** What `body` wrote to the board's log (stderr). */
async function loggedBy(body: LoggedBody): Promise<string> {
  const written: string[] = [];
  await withWriter(((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write, body);
  return written.join("");
}

/** Runs `body` with the standard error writer replaced by `write`, and restores the writer however `body` ends. */
async function withWriter(write: typeof process.stderr.write, body: LoggedBody): Promise<void> {
  const original = process.stderr.write;
  try {
    process.stderr.write = write;
    await body();
  } finally {
    process.stderr.write = original;
  }
}

test("A11-550: an address whose repository cannot be mapped to a clone (the reviewer's gate does not load) is kept, and the log says once that it was not checked", async () => {
  const context = { deps: programStandIns(), recordSaid: new Set<string>(), settings: { clones: { "agent-org": "/repos/agent-org" } } } as unknown as PoolContext;
  const entry = { ticket: { key: "NBF-1" }, repos: ["agent-org"] } as unknown as Entry;
  const kept: (readonly OpenedPull[])[] = [];
  const logged = await loggedBy(async () => {
    kept.push(await watchableOpened(context, entry, [FIXTURE]), await watchableOpened(context, entry, [FIXTURE]));
  });
  assert.deepEqual(kept, [[FIXTURE], [FIXTURE]], "an unknown is not a refusal");
  assert.equal(logged.split("\n").filter((text) => text.includes("could not be mapped")).length, 1, "and it is said once");
  assert.match(logged, /NBF-1: the repositories of the pull requests it opened could not be mapped to this machine's clones \(the gate is not loaded: loadReviewerGate runs first\), so they were not checked and are watched/);
});
