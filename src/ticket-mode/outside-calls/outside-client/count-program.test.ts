import assert from "node:assert/strict";
import { test } from "node:test";

import { createCallLedger } from "../call-outcomes.ts";
import { countProgram } from "./count-program.ts";

/**
 * A `gh` answer as `exec` gives it.
 * @param status the exit status, or null when the program could not be run or was cut
 * @param stderr the program's error output
 */
const ghExit = (status: number | null, stderr = "") => ({ status, stdout: "", stderr });

test("A gh call is counted by the one rule: a failure another try could get past is a failed call, and an answer GitHub gave is not; any other program is not a call to GitHub", () => {
  const ledger = createCallLedger(() => 1000);
  for (const answer of [ghExit(1, "HTTP 500"), ghExit(null, "spawn gh ETIMEDOUT"), ghExit(1, "HTTP 429: API rate limit exceeded"), ghExit(1, "HTTP 404"), ghExit(8), ghExit(0)]) countProgram("/home/agent/.local/bin/gh", answer, ledger);
  countProgram("ssh", ghExit(1, "HTTP 500"), ledger);
  countProgram("claude", ghExit(null, "timeout"), ledger);
  assert.deepEqual(ledger.figures().github, { calls: 6, failures: 3, failuresPer100: 50 });
});

test("A herdr program is counted by the same rule as the herdr figure (A11-436 step 3): herdr cut at its bound or its server unreachable is a failed call, and a refusal herdr gave is not", () => {
  const ledger = createCallLedger(() => 1000);
  for (const answer of [ghExit(null, "spawn herdr ETIMEDOUT"), ghExit(1, "Connection refused (os error 111)"), ghExit(1, "{\"error\":{\"code\":\"agent_not_found\"}}"), ghExit(0)]) countProgram("herdr", answer, ledger);
  assert.deepEqual(ledger.figures().herdr, { calls: 4, failures: 2, failuresPer100: 50 });
  assert.deepEqual(ledger.figures().github, { calls: 0, failures: 0, failuresPer100: 0 }, "a herdr call is not a call to GitHub");
});
