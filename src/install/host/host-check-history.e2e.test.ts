// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a temporary directory holds the history, and the one program run is a script this file writes there
/** HEY-37: the update's step with its real program runner. The rest is in `host-check-history.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { parseHistory, recordHostCheck } from "./host-check-history.ts";

/** A tool, in a directory named from `prefix`, whose `current` release has a `host:check` that reports the arguments and host file it was given, as findings. */
function toolThatReports(prefix: string): string {
  const tool = join(temporaryDirectory(prefix), "tool");
  mkdirSync(join(tool, "current", "src"), { recursive: true });
  writeFileSync(join(tool, "current", "src", "bin.ts"), "process.stdout.write(JSON.stringify({ asked: true, findings: [{ unit: process.argv.slice(2).join(' '), problem: String(process.env.ATOMAUT_HOST) }], notes: [] }));\n");
  return tool;
}

test("the step runs `host:check --json` of the release `current` names as a program, with the host file, and keeps what it said", () => {
  const tool = toolThatReports("history-step-");
  const path = join(temporaryDirectory("history-step-file-"), "home", "host-check-history.jsonl");
  const said = recordHostCheck({ tool, path, move: { from: "v0.1.0", to: "v0.2.0" } }, { now: () => 7, env: { ATOMAUT_HOST: "/h/host.json" } });
  assert.deepEqual(parseHistory(readFileSync(path, "utf8")), [{ at: 7, from: "v0.1.0", to: "v0.2.0", reading: { ok: true, findings: [{ unit: "host:check --json", problem: "/h/host.json" }] } }]);
  assert.deepEqual(said, { said: [`host check history: kept 1 finding for v0.2.0 in ${path}`], failed: [] });
});
