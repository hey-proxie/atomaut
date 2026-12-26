// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `stop` and `status` of herdr in this process against a HOME and a host file that do not exist, so each refuses before it reaches herdr or a service manager
import { test } from "node:test";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { CommandAnswer } from "./service-cli.types.ts";
import { crashingAsNode, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { runCommand } from "../shell-command/command-exit.ts";
import { defaultServiceDependencies, main } from "../service.ts";
import assert from "node:assert/strict";

/** What `service-cli.ts` does with `arguments_`, in this process. That it runs as a program is shown in `service-cli.e2e.test.ts`. */
function agentOrg(arguments_: string[]) {
  const home = temporaryDirectory("service-cli-");
  const environment = { HOME: home, ATOMAUT_HOST: join(home, "no-such-host.json") };
  return inProcess(crashingAsNode(() => runCommand(arguments_.join(" "), () => main(arguments_, defaultServiceDependencies()))), environment);
}

test("stop and status of herdr run through the same entry and refuse or answer, never end silently", async () => {
  for (const verb of ["stop", "status"]) assertRefusedOrAnswered(verb, await agentOrg([verb, "herdr"]));
});

function assertRefusedOrAnswered(verb: string, { status, stderr }: CommandAnswer) {
  assert.doesNotMatch(stderr, /unsettled|ended before it finished/);
  assert.ok(status === 2 || status === 3, `${verb}: exit ${status}: ${stderr}`);
}
