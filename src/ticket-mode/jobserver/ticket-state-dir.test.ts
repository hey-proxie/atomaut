// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- host files in a throwaway folder
/** HEY-249: the trace jobs find the board's socket where ticket mode's settings put it */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { ticketStateDirOf } from "./ticket-state-dir.ts";

test("HEY-249: the state directory is the host file's, a run's file first, else the default under the home", () => {
  const home = tmpDir("state-dir-");
  const [host, run] = ["host.json", "run.json"].map((name) => join(home, name)) as [string, string];
  writeFileSync(host, JSON.stringify({ stateDir: "/srv/host" }));
  writeFileSync(run, JSON.stringify({ stateDir: "/srv/run" }));
  assert.equal(ticketStateDirOf({ ATOMAUT_HOST: host }, home), "/srv/host");
  assert.equal(ticketStateDirOf({ ATOMAUT_HOST: host, ATOMAUT_TICKET_HOST: run }, home), "/srv/run");
  assert.equal(ticketStateDirOf({}, home), join(home, ".local", "state", "atomaut"));
});
