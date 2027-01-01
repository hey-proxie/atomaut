/** module: HEY-558 -- how a run of the client's `trial` command that did not go through is told apart */
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { fleetTrialVia } from "./call.ts";
import { FleetTrialUnknownError } from "./unknown.ts";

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

test("HEY-673: both older usage lines are told apart from each other and from that of a client that knows the subcommand", async () => {
  const noTrial = clientThat('echo "usage: fleet capture|job|lease|status ..." >&2; exit 2');
  const noNotices = clientThat('echo "usage: fleet trial wait --label <ticket> | told <ask> | idle   [--json]" >&2; exit 2');
  const knows = clientThat('echo "usage: fleet trial wait --label <ticket> | idle | notices   [--json]" >&2; exit 2');
  await assert.rejects(fleetTrialVia({ command: [noTrial] })(["notices"]), { name: "FleetTrialUnknownError", message: `${noTrial} does not know \`trial\`` });
  await assert.rejects(fleetTrialVia({ command: [noNotices] })(["notices"]), { name: "FleetTrialSubcommandUnknownError", message: `${noNotices} does not know \`trial notices\`` });
  await assert.rejects(fleetTrialVia({ command: [knows] })(["notices"]), { name: "Error" });
  await assert.rejects(fleetTrialVia({ command: [noNotices] })(["wait"]), { name: "Error" });
});

test("HEY-558: a client that ignores the polite signal is killed at its time limit, and the failure says so", async () => {
  const client = clientThat("trap '' TERM\nfor each in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do sleep 0.1; done");
  await assert.rejects(fleetTrialVia({ command: [client], timeoutMs: 300 })(["told", "ta-1"]), { message: "fleet trial told did not answer in 0.3 s" });
});
