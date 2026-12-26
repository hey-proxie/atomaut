// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the sweep runs in this process and every program it starts is answered here; nothing reaches the real `gh` or the network
import { test } from "node:test";
import assert from "node:assert/strict";
import { answeringPrograms } from "../../../src/lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../../src/lib/stand-ins/stand-in-programs.test.support.types.ts";
import { main } from "../../../src/close-rows-sweep.ts";
import { asProgram, inProcess } from "../../../src/lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import type { SweepScript } from "./close-rows-sweep-retry-process.types.ts";

const SWEEP = new URL("../../../src/commands/close-rows-sweep-cli.ts", import.meta.url);

const LISTED = JSON.stringify({ data: { repository: { pullRequests: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } });

/**
 * Runs the sweep with a `gh` whose merged-list reads answer `seq` in order (`ok` is an empty list; anything else is `gh: HTTP <it>`), and `SWEEP_RETRY_TRANSIENT`
 * set to `on` (or unset when `on` is false). Returns the exit, what it printed, and how many merged-list reads `gh` was asked.
 * It runs the sweep's own entry, so the plugin's refusal, which carries the HTTP 502 the retry reads, is what the sweep sees.
 */
async function runSweep({ seq, on }: SweepScript) {
  let listed = 0;
  const gh: StandIn = ({ file, args }) => {
    if (file !== "gh" || args.every((a) => !(a.startsWith("query=") && a.includes("pullRequests(")))) return { status: 1 };
    const answer = seq[Math.min(listed++, seq.length - 1)];
    return answer === "ok" ? { stdout: LISTED } : { status: 1, stderr: `gh: HTTP ${answer}\n` };
  };
  const environment = { GITHUB_REPOSITORY: "a11ign/agent-org", SWEEP_RETRY_TRANSIENT: on ? "1" : undefined };
  const run = await answeringPrograms(gh, () => inProcess(asProgram(SWEEP, [], () => main()), environment, temporaryDirectory("close-rows-sweep-retry-")));
  return { run, listed };
}


test("done-when 1, end to end: a 502 then a list runs the sweep to DONE (exit 0) with the switch ON, and says it retried", async () => {
  const { run, listed } = await runSweep({ seq: ["502", "ok"], on: true });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(listed, 2, "read twice");
  assert.match(run.stdout, /SWEEP: the merged-PR read answered a transient 5xx on attempt 1 of 3 -- reading again\./);
  assert.match(run.stdout, /SWEEP: no PRs merged into main in the last 45m\./);
});

test("done-when 1, the control: the same 502 then list with the switch OFF is today's single read and exits CANNOT ASK (2)", async () => {
  const { run, listed } = await runSweep({ seq: ["502", "ok"], on: false });
  assert.equal(run.status, 2, run.stderr + run.stdout);
  assert.equal(listed, 1, "one read, as before");
});

test("done-when 1, the control's CANNOT ASK names the failed read and says nothing about a retry", async () => {
  const { run } = await runSweep({ seq: ["502", "ok"], on: false });
  assert.match(run.stderr, /^CANNOT ASK: listing merged PRs failed -- Command failed: gh api graphql /m);
  assert.doesNotMatch(run.stderr + run.stdout, /attempts|reading again/, "the OFF path says nothing about a retry");
});

test("done-when 2, end to end: every read answers 502 and the sweep exits CANNOT ASK after exactly 3 attempts, naming them", async () => {
  const { run, listed } = await runSweep({ seq: ["502"], on: true });
  assert.equal(run.status, 2, run.stderr + run.stdout);
  assert.equal(listed, 3, "three attempts and no fourth");
  assert.match(run.stderr, /^CANNOT ASK: listing merged PRs failed -- all 3 attempts failed, the last with: Command failed: gh api graphql /m);
});

test("the 4xx clause, end to end: a 404 is reported without any attempt count", async () => {
  const { run } = await runSweep({ seq: ["404"], on: true });
  assert.doesNotMatch(run.stderr, /attempts/);
});
