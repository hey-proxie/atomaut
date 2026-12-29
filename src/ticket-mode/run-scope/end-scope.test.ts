/** HEY-559: a left scope is stopped, and what is still there after the grace is killed. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { Ending } from "./end-scope.test.types.ts";
import { endScope, STOP_GRACE_MS } from "./end-scope.ts";
import type { ScopeSeams } from "./scope.types.ts";
import { fakeHost } from "./scope-fixture.ts";

const SCOPE = "agent-org-run-reviewer_1-1797856724574.scope";

/** A stop of a scope that is `loaded` after the grace, or not, over a manager that refuses the call `refuses` names: the calls, the waits and what was said. */
async function ended({ loaded, refuses }: Ending) {
  const calls: (readonly string[])[] = [];
  const waits: number[] = [];
  const said: string[] = [];
  const answers = [...loaded];
  const seams: ScopeSeams = {
    ...fakeHost({}).seams,
    wait: async (ms) => { waits.push(ms); },
    isLoaded: async () => nextOf(answers),
    busctl: async (commandArguments) => {
      calls.push(commandArguments);
      if (refuses !== undefined && commandArguments.includes(refuses)) throw new Error("Access denied");
    },
  };
  const stop = await endScope(seams, SCOPE, (line) => { said.push(line); });
  await new Promise((done) => setImmediate(done));
  return { stop, calls: calls.map((call) => call.slice(call.findIndex((word) => word === "StopUnit" || word === "KillUnit"))), waits, said };
}

/** The next of `answers`, the last of which stays. */
function nextOf(answers: boolean[]): boolean {
  return answers.length > 1 ? present(answers.shift(), "an answer") : answers[0];
}

test("a scope still loaded after the grace has all of its processes sent SIGKILL, which is said", async () => {
  const made = await ended({ loaded: [true] });
  assert.equal(STOP_GRACE_MS, 10_000);
  assert.deepEqual([made.stop, made.waits], ["stopped", [10_000]]);
  assert.deepEqual(made.calls, [["StopUnit", "ss", SCOPE, "replace"], ["KillUnit", "ssi", SCOPE, "all", "9"]]);
  assert.deepEqual(made.said, ["had not ended 10 s after SIGTERM, so SIGKILL was sent to what was left of it"]);
});

test("a scope that ended within the grace is not killed", async () => {
  const made = await ended({ loaded: [false] });
  assert.deepEqual([made.calls.length, made.said], [1, []]);
});

test("a kill the manager refuses is said, unless the scope has gone meanwhile", async () => {
  const refused = await ended({ loaded: [true], refuses: "KillUnit" });
  assert.deepEqual(refused.said, ["could not be killed (Access denied)"]);
  const gone = await ended({ loaded: [true, false], refuses: "KillUnit" });
  assert.deepEqual(gone.said, []);
});

test("a stop that finds the scope gone starts no grace", async () => {
  const made = await ended({ loaded: [false], refuses: "StopUnit" });
  assert.deepEqual([made.stop, made.waits, made.calls.length], ["gone", [], 1]);
});
