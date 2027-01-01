/**
 * `atomaut eval run --live` on a real host file: nothing said of `tickets.evalLive` refuses it before anything starts, and `true` lets it past that refusal.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const WORDS = ["src/commands/ticket-eval/eval-cli.ts", "run", "--baseline", "HEAD", "--candidate", "HEAD", "--live", "--max-usd", "1"];

/** What `eval run --live` answers on a host whose file holds `tickets`. */
function liveRun(tickets: object) {
  const root = temporaryDirectory("atomaut-test-eval-host-");
  const hostFile = join(root, "host.json");
  writeFileSync(hostFile, JSON.stringify({ clones: { widgets: root }, stateDir: join(root, "state"), tickets }));
  return runNode({ dir: root, env: { ...process.env, ATOMAUT_HOST: hostFile, ATOMAUT_TICKET_HOST: hostFile } }, ROOT, WORDS);
}

test("a host file that says nothing of tickets.evalLive refuses a live run", () => {
  const { status, output } = liveRun({});
  assert.equal(status, 2);
  assert.match(output, /REFUSED: live runs are off: set tickets\.evalLive to true/);
});

test("a host file with tickets.evalLive true is not refused for the switch", () => {
  assert.doesNotMatch(liveRun({ evalLive: true }).output, /live runs are off/);
});
