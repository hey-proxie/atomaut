/**
 * HEY-561: a run can only hold. It may not mark a held pull request ready, write the record of holds, or reach the owner's routes and tools.
 */
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { main } from "../hook.ts";
import { appendHeldPull } from "../pull-opening/held-pulls.ts";
import { HELD_PULLS_FILE, OPENED_FILE, READY_FILE } from "../worker-files/worker-files.ts";

const HELD = "https://github.com/hey-proxie/atomaut/pull/12";
const OTHER = "https://github.com/hey-proxie/atomaut/pull/13";

/** A run's folder on a machine whose pull requests are marked ready, that opened both pull requests and, unless `held` says not, holds `HELD`. */
function run({ held = true } = {}) {
  const directory = temporaryDirectory("hook-held-");
  appendFileSync(join(directory, OPENED_FILE), [HELD, OTHER].map((url) => JSON.stringify({ repo: "hey-proxie/atomaut", url })).join("\n") + "\n");
  writeFileSync(join(directory, READY_FILE), "");
  if (held) appendHeldPull(directory, { url: HELD, held: true, reason: "the migration", who: null, at: "2026-12-29T00:00:00Z" });
  const call = (tool_name: string, tool_input: Record<string, unknown>) => main(JSON.stringify({ tool_name, tool_input }), ["pre-tool-use", directory]);
  return { directory, call, bash: (command: string) => call("Bash", { command }) };
}

test("HEY-561: a held pull request is not marked ready by its address, though the run opened it, nor by the form that names none", () => {
  const { bash } = run();
  const refused = [`gh pr ready ${HELD}`, "gh pr ready", `cd /x && gh pr ready ${HELD} --repo hey-proxie/atomaut`].map((command) => bash(command));
  assert.deepEqual(refused.map(({ code, say }) => [code, /released by the owner alone/.test(say.join(""))]), [[2, true], [2, true], [2, true]]);
  assert.equal(bash(`gh pr ready ${OTHER}`).code, 0, "a pull request not held is still the run's to mark ready");
});

test("HEY-561: with nothing held, the run marks its own pull request ready as before", () => {
  const { bash } = run({ held: false });
  assert.equal(bash(`gh pr ready ${HELD}`).code, 0);
  assert.equal(bash("gh pr ready").code, 0);
});

test("HEY-561: a record that cannot be read refuses every one of them", () => {
  const { directory, bash } = run({ held: false });
  writeFileSync(join(directory, HELD_PULLS_FILE), "broken\n");
  const refused = bash(`gh pr ready ${OTHER}`);
  assert.equal(refused.code, 2);
  assert.match(refused.say.join(""), /cannot be read/);
});

test("HEY-561: the run writes no line of the record, and reaches neither route nor tool", () => {
  const { directory, bash, call } = run();
  const record = join(directory, HELD_PULLS_FILE);
  assert.equal(bash(`echo '{}' >> ${record}`).code, 2);
  assert.equal(call("Write", { file_path: record, content: "" }).code, 2);
  for (const route of ["hold", "release"]) assert.equal(bash(`curl -X POST http://127.0.0.1:4111/api/pulls/${route}`).code, 2, route);
  for (const tool of ["hold_pr", "release_pr"]) assert.equal(call(`mcp__agent-org__${tool}`, {}).code, 2, tool);
});
