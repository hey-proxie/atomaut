/**
 * tidyRoster keeps its told-once memory in the state directory, so the test stands a shadow copy in for it and no run touches the real one.
 */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, test } from "node:test";

import { hostSeams } from "../../agent-tool-update/host-seams.ts";
import { HERDR_AGENT_NAME, herdrAgentName } from "../../herdr-agents/agent-start.ts";
import { present } from "../../lib/present.ts";
import { promptWithContext } from "../../sessions/prompt-session-program.ts";
import { clearContext } from "../../ticket-mode/seat-prompt/context-reset.ts";
import { sessionAllowance } from "../../ticket-mode/seat-prompt/seat-allowance.ts";
import type { HerdrRun, RestoreClock } from "./herdr-agent-call-sites.types.ts";

/**
 * herdr answers `invalid_agent_name` to a name over 32 characters, so every call sends the shortened name.
 */
const LONG = "worker-announcement-emulator-1000";
const SHORT = herdrAgentName(LONG);

/** A herdr that records each call and answers `{}`, as the `run` seam of an order's delivery. */
function recorder() {
  const calls: string[][] = [];
  const run = (commandArguments: string[]): string => {
    calls.push(commandArguments);
    return "{}";
  };
  const named = (verb: string) => calls.filter((commandArguments) => commandArguments[commandArguments.indexOf("agent") + 1] === verb).map((commandArguments) => commandArguments[commandArguments.indexOf("agent") + 2]);
  return { run, calls, named };
}

test("the long label is one herdr rejects and the shortened name is one it takes", () => {
  assert.ok(LONG.length > 32);
  assert.match(SHORT, HERDR_AGENT_NAME);
});

test("A11-241: `agent prompt` of a delivered order (prompt-session promptWithContext) is addressed by the short name", () => {
  const herdr = recorder();
  promptWithContext(herdr.run, { label: LONG, text: "an order" }, { sleep: () => {} });
  assert.ok(herdr.named("prompt").length > 0);
  assert.deepEqual([...new Set(herdr.named("prompt"))], [SHORT]);
});

test("A11-241: `agent prompt` and `agent wait` of a /clear (clearContext) are addressed by the short name", () => {
  const herdr = recorder();
  assert.equal(clearContext(herdr.run, LONG, () => {}), null);
  assert.deepEqual(herdr.named("prompt"), [SHORT]);
  assert.deepEqual(herdr.named("wait"), [SHORT]);
});

test("A11-241: `agent get` of an allowance (sessionAllowance) is addressed by the short name", () => {
  const herdr = recorder();
  sessionAllowance(LONG, { run: herdr.run, home: "/nonexistent-home" });
  assert.deepEqual(herdr.named("get"), [SHORT]);
});

const madeDirectories: string[] = [];
after(() => { for (const directory of madeDirectories) rmSync(directory, { recursive: true, force: true }); });

test("A11-241: the smoke scratch pane's workspace, agent start and agent read use one name within herdr's limit, even when its timestamp suffix is long (agent-tool-update)", () => {
  const herdr = recorder();
  const created = JSON.stringify({ result: { workspace: { workspace_id: "w1" }, root_pane: { pane_id: "w1:p1" } } });
  const run = (commandArguments: string[]): string => (herdr.run(commandArguments) && commandArguments.includes("create") ? created : "{}");
  smokeWithFarFutureClock(run);
  const create = present(herdr.calls.find((commandArguments) => commandArguments.includes("create")), "the herdr call that creates a workspace");
  const [started] = herdr.named("start");
  assert.match(started, HERDR_AGENT_NAME);
  assert.equal(create[create.indexOf("--label") + 1], started, "the workspace label is the agent's name, as it was");
  assert.deepEqual(herdr.named("read"), [started]);
});

function smokeWithFarFutureClock(run: HerdrRun): void {
  const restoreClock = setFarFutureClock();
  try {
    hostSeams({ home: "/nonexistent", herdr: run }).smoke("worker", ["--model", "x"]);
  } finally {
    restoreClock();
  }
}

function setFarFutureClock(): RestoreClock {
  const now = Date.now;
  Date.now = () => 10 ** 40;
  return () => { Date.now = now; };
}
