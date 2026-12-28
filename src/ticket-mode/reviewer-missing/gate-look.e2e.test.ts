/** HEY-66, end to end: the real child refuses on a host file with no project declaration, and loads the gate once there is one. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { realExecAsync } from "../../plugins/active.ts";
import { hostFile, primaryHost } from "../board-server/serve-ticket-only-host.test.support.ts";
import { HOST_FILE_ENV } from "../jobserver/ticket-state-directory.ts";
import { TICKET_ENV } from "../worktree-command.ts";
import { lookAtGate } from "./gate-look.ts";

/** A look at the gate by a child that reads the host file `host`. */
const lookOn = (host: string) => lookAtGate(runningOn(host));

/** Runs a program as the board does, with `host` for its host file and no ticket run's variables. */
function runningOn(host: string): typeof realExecAsync {
  const overHost = { env: { [HOST_FILE_ENV]: host }, withoutEnv: [TICKET_ENV.key, TICKET_ENV.branch] };
  return (file, commandArguments, options = {}) => {
    const onHost = { ...options, ...overHost };
    return realExecAsync(file, commandArguments, onHost);
  };
}

test("HEY-66: the child answers the refusal of a host with no primary, and no refusal once the host declares one", async () => {
  const root = temporaryDirectory("reviewer-gate-look-");
  const refused = await lookOn(await hostFile(root, {}));
  assert.ok("refusal" in refused && refused.refusal !== null && refused.refusal.includes("primary"), JSON.stringify(refused));
  const declared = primaryHost(root);
  const host = await hostFile(root, declared);
  assert.deepEqual(await lookOn(host), { refusal: null });
});
