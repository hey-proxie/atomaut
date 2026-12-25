// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `stop` and `status` of herdr in this process against a HOME and a host file that do not exist, so each refuses before it reaches herdr or a service manager
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { crashingAsNode, inProcess } from "../../lib/in-process-command.test.support.ts";
import { runCommand } from "../shell-command/command-exit.ts";
import { main } from "../service.ts";

/** What `service-cli.ts` does with `args`, in this process. That it runs as a program is shown in `service-cli.e2e.test.ts`. */
function agentOrg(args: string[]) {
  const home = tmpDir("service-cli-");
  const env = { HOME: home, ATOMAUT_HOST: join(home, "no-such-host.json") };
  return inProcess(crashingAsNode(() => runCommand(args.join(" "), () => main(args))), env);
}

test("stop and status of herdr run through the same entry and refuse or answer, never end silently", async () => {
  for (const verb of ["stop", "status"]) assertRefusedOrAnswered(verb, await agentOrg([verb, "herdr"]));
});

function assertRefusedOrAnswered(verb: string, { status, stderr }: { status: number | null; stderr: string }) {
  assert.doesNotMatch(stderr, /unsettled|ended before it finished/);
  assert.ok(status === 2 || status === 3, `${verb}: exit ${status}: ${stderr}`);
}
