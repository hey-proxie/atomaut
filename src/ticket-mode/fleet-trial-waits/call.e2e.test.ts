/** module: HEY-558 -- how a run of the client's `trial` command that did not go through is told apart */
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { FleetTrialUnknownError,fleetTrialVia } from "./call.ts";

/** A `fleet` that does what `body` says. */
function clientThat(body: string): string {
  const script = join(temporaryDirectory("fleet-call-"), "fleet");
  writeFileSync(script, `#!/bin/sh\n${body}\n`);
  chmodSync(script, 0o755);
  return script;
}

test("HEY-558: the usage line of a client that knows trial is an ordinary failure, not an older client", async () => {
  const client = clientThat('echo "usage: fleet trial wait --label <ticket>" >&2; exit 2');
  await assert.rejects(fleetTrialVia({ command: [client] })(["wait"]), (error: Error) => !(error instanceof FleetTrialUnknownError) && error.message === "fleet trial wait failed: usage: fleet trial wait --label <ticket>");
});

test("HEY-558: a client that ignores the polite signal is killed at its time limit, and the failure says so", async () => {
  const client = clientThat("trap '' TERM\nfor each in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do sleep 0.1; done");
  await assert.rejects(fleetTrialVia({ command: [client], timeoutMs: 300 })(["told", "ta-1"]), { message: "fleet trial told did not answer in 0.3 s" });
});
