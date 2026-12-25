// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the sweep runs as a subprocess with a fake `gh` first on PATH, which answers from a file; nothing reaches the real `gh` or the network
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { temporaryDirectory } from "../../../src/lib/tmp-fixture.ts";
import type { SweepScript } from "./close-rows-sweep-retry-process.types.ts";

const SWEEP = fileURLToPath(new URL("../../../src/close-rows-sweep.ts", import.meta.url));

/**
 * Runs the sweep with a `gh` whose merged-list reads answer `seq` in order (`ok` is an empty list; anything else is `gh: HTTP <it>`), and `SWEEP_RETRY_TRANSIENT`
 * set to `on` (or unset when `on` is false). Returns the exit, what it printed, and how many merged-list reads the fake was asked.
 * It runs the real sweep as a process, so the plugin's refusal, which carries the HTTP 502 the retry reads, is what the sweep sees.
 */
function runSweep({ seq, on }: SweepScript) {
  const directory = temporaryDirectory("close-rows-sweep-retry-");
  const calls = join(directory, "calls.log");
  const binDirectory = join(directory, "bin");
  const fakeGh = join(binDirectory, "gh");
  mkdirSync(binDirectory);
  writeFileSync(fakeGh, `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
const query = args.find((a) => a.startsWith("query=")) ?? "";
if (query.includes("pullRequests(")) {
  const answered = existsSync(${JSON.stringify(calls)}) ? readFileSync(${JSON.stringify(calls)}, "utf8").split("\\n").filter((l) => l === "list").length : 0;
  appendFileSync(${JSON.stringify(calls)}, "list\\n");
  const answer = ${JSON.stringify(seq)}[Math.min(answered, ${seq.length - 1})];
  if (answer === "ok") {
    console.log(JSON.stringify({ data: { repository: { pullRequests: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } }));
    process.exit(0);
  }
  console.error(\`gh: HTTP \${answer}\`);
  process.exit(1);
}
process.exit(1);
`);
  chmodSync(fakeGh, 0o755);

  const environment: Record<string, string | undefined> = { ...process.env, PATH: `${binDirectory}:${process.env.PATH}`, GITHUB_REPOSITORY: "a11ign/agent-org" };
  if (on) environment.SWEEP_RETRY_TRANSIENT = "1";
  else delete environment.SWEEP_RETRY_TRANSIENT;
  const run = spawnSync(process.execPath, [SWEEP], { cwd: directory, encoding: "utf8", env: environment as NodeJS.ProcessEnv });
  const listed = existsSync(calls) ? readFileSync(calls, "utf8").split("\n").filter((line) => line === "list").length : 0;
  return { run, listed };
}

test("done-when 1, end to end: a 502 then a list runs the sweep to DONE (exit 0) with the switch ON, and says it retried", () => {
  const { run, listed } = runSweep({ seq: ["502", "ok"], on: true });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(listed, 2, "read twice");
  assert.match(run.stdout, /SWEEP: the merged-PR read answered a transient 5xx on attempt 1 of 3 -- reading again\./);
  assert.match(run.stdout, /SWEEP: no PRs merged into main in the last 45m\./);
});

test("done-when 1, the control: the same 502 then list with the switch OFF is today's single read and exits CANNOT ASK (2)", () => {
  const { run, listed } = runSweep({ seq: ["502", "ok"], on: false });
  assert.equal(run.status, 2, run.stderr + run.stdout);
  assert.equal(listed, 1, "one read, as before");
});

test("done-when 1, the control's CANNOT ASK names the failed read and says nothing about a retry", () => {
  const { run } = runSweep({ seq: ["502", "ok"], on: false });
  assert.match(run.stderr, /^CANNOT ASK: listing merged PRs failed -- Command failed: gh api graphql /m);
  assert.doesNotMatch(run.stderr + run.stdout, /attempts|reading again/, "the OFF path says nothing about a retry");
});

test("done-when 2, end to end: every read answers 502 and the sweep exits CANNOT ASK after exactly 3 attempts, naming them", () => {
  const { run, listed } = runSweep({ seq: ["502"], on: true });
  assert.equal(run.status, 2, run.stderr + run.stdout);
  assert.equal(listed, 3, "three attempts and no fourth");
  assert.match(run.stderr, /^CANNOT ASK: listing merged PRs failed -- all 3 attempts failed, the last with: Command failed: gh api graphql /m);
});

test("the 4xx clause, end to end: a 404 exits CANNOT ASK after one read, switch ON, and is not retried", () => {
  const { run, listed } = runSweep({ seq: ["404"], on: true });
  assert.equal(run.status, 2, run.stderr + run.stdout);
  assert.equal(listed, 1, "one read");
});

test("the 4xx clause, end to end: a 404 is reported without any attempt count", () => {
  const { run } = runSweep({ seq: ["404"], on: true });
  assert.doesNotMatch(run.stderr, /attempts/);
});
