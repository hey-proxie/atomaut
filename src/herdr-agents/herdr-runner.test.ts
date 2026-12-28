/** HEY-413: which refusals of herdr's the journal takes as errors. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { shapeOf } from "../monitoring/own-journal/rules.ts";
import { boardLogOf } from "../ticket-mode/board-log/board-log-capture.ts";
import { herdrAnswer } from "./herdr-runner.ts";

const refusal = (code: string): string => `{"error":{"code":"${code}","message":"refused"},"id":"cli:agent:read"}\n`;

/**
 * What `herdrAnswer` writes to standard error when `arguments_` is refused with `code`, one entry a journal line. It throws whatever it writes.
 * @param arguments_ the arguments of the call that herdr refuses
 * @param code the code herdr refuses it with
 */
async function journalOf(arguments_: string[], code: string): Promise<string[]> {
  const said = await boardLogOf(async () => {
    assert.throws(() => herdrAnswer(arguments_, { status: 1, stdout: "", stderr: refusal(code) }), new RegExp(code));
  });
  return said.join("").split("\n").filter(Boolean);
}

const levelsOf = (lines: string[]) => lines.map((line) => shapeOf({ _SYSTEMD_USER_UNIT: "atomaut-instance.service" }, line).level);

test("HEY-413: a read of a busy agent's pane is refused as info", async () => {
  for (const read of ["agent", "pane"]) assert.deepEqual(levelsOf(await journalOf(["--session", "org", read, "read", "w1"], "agent_not_idle")), ["info"], `${read} read`);
});

test("HEY-413: a busy agent's refusal of anything but a read stays an error", async () => {
  assert.deepEqual(levelsOf(await journalOf(["--session", "org", "agent", "prompt", "w1", "read this"], "agent_not_idle")), ["error"]);
});

test("HEY-413: another refusal of a read stays an error, and a pane that is gone says nothing", async () => {
  assert.deepEqual(levelsOf(await journalOf(["--session", "org", "agent", "read", "w1"], "agent_blocked_failure")), ["error"]);
  assert.deepEqual(await journalOf(["--session", "org", "agent", "read", "w1"], "pane_not_found"), []);
});
