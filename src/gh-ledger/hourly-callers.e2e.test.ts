/**
 * The ledger keeps only the first 160 characters of a caller, so a preload ahead of a script can push the script's name past the cut.
 */
/**
 * no-token: gh -- the wrapper is RUN here against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.
 *
 * (a11ign/a11ign#4148 residual) WHO SPENT THE POOL, PER HOUR: the caller reaches the ledger WITH its script's name (the unit's `--import` preload is taken out before the
 * 160-character cut), and the hourly rollup carries that script, so `--per-hour --top` can say which caller spent an hour the raw ledger no longer holds.
 */

import { ACCOUNT, host, WRAPPER } from "./wrapper-host-fixture.ts";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { inProcess } from "../lib/in-process-command.test.support.ts";
import { main } from "../gh-ledger.ts";
import { test } from "node:test";
import { join } from "node:path";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseLedger } from "./parse-ledger.ts";
import { callerScript } from "./top-callers.ts";
import { parseRollup, rollupPathOf, perHourCallers, NO_CALLER, perHour } from "./hourly-callers.ts";

/**
 * One ledger line as `plugins/github/wrapper/gh` writes it (nine fields), for a hand-made ledger.
 * @param time the call's time in ISO form, as the ledger writes it
 * @param caller the command line of the process that made the call
 * @param over the resource, cost or command to write in place of the defaults
 * @param over.resource the resource the call used, in place of `graphql?`
 * @param over.cost the call's cost in points, or empty
 * @param over.command the gh command, in place of `pr list`
 */
const written = (time: string, caller: string, over: { resource?: string; cost?: number | ""; command?: string } = {}) =>
  [time, ACCOUNT, over.resource ?? "graphql?", over.cost ?? "", "0", over.command ?? "pr list", "-", caller, "-"].join("\t");

/**
 * `gh-ledger.ts <ledger> --per-hour [--top n]`, its entry run in this process.
 * @param ledger the path of the ledger file to read
 * @param flags the flags that follow `--per-hour`, such as `--top 2`
 */
const readHours = async (ledger: string, ...flags: string[]) => {
  const ran = await inProcess(() => main([ledger, "--per-hour", ...flags]));
  assert.equal(ran.status, 0, ran.stderr);
  return ran.stdout;
};

test("#4148 residual: a unit started under the crash-exit preload arrives at the ledger WITH its script's name, though preload and path are over 160 characters", () => {
  const rig = host();
  const base = join(rig.root, "units");
  const dir = join(base, "u".repeat(Math.max(1, 110 - base.length - 1)));
  mkdirSync(join(dir, "src", "lib"), { recursive: true });
  const preload = join(dir, "src", "lib", "crash-exit.ts");
  writeFileSync(preload, "export {};\n");
  writeFileSync(join(dir, "src", "work-gate.ts"), 'import { spawnSync } from "node:child_process";\nconst r = spawnSync("sh", [process.env.WRAPPER_UNDER_TEST ?? "", "pr", "list"], { stdio: "ignore" });\nprocess.exit(r.status ?? 1);\n');
  const argv = [process.execPath, "--import", pathToFileURL(preload).href, "src/work-gate.ts"];
  const whole = argv.join(" ");
  const bare = [process.execPath, "src/work-gate.ts"].join(" ");
  assert.ok(whole.length > 160 && whole.indexOf("work-gate.ts") >= 160, `POSITIVE CONTROL: the preload must push the name past the cut, or this proves nothing (${whole.indexOf("work-gate.ts")} of ${whole.length})`);
  assert.ok(bare.length < 160, "POSITIVE CONTROL: without its preload the same unit fits, so the preload is what lost the name");
  const spawned = spawnSync(argv[0], argv.slice(1), { cwd: dir, env: { ...rig.env, WRAPPER_UNDER_TEST: WRAPPER }, encoding: "utf8" });
  assert.equal(spawned.status, 0, spawned.stderr);
  const [entry, ...rest] = parseLedger(readFileSync(rig.ledger, "utf8"));
  assert.equal(rest.length, 0, "one call, one line");
  assert.ok(entry.caller.length <= 160, "the cut is still there");
  assert.doesNotMatch(entry.caller, /--import/, "the preload is not what the ledger keeps");
  assert.equal(callerScript(entry.caller), "work-gate.ts", `the script's name reached the reader (caller: ${entry.caller})`);
});

/** Callers of every shape the host sees, read by `callerScript` and, in awk, by the wrapper's rollup: the two must name the same script for each. */
const CALLERS = [
  "/home/agent/.local/opt/node-v24.21.0-linux-x64/bin/node --import file:///home/agent/repos/agent-org/src/lib/crash-exit.ts /home/agent/repos/agent-org/src/work-gate.ts --json",
  "/home/agent/.local/bin/node --import=./src/lib/crash-exit.ts src/work-tick.ts",
  "/home/agent/.local/bin/node  /home/agent/repos/agent-org/src/work-gate.ts",
  "/usr/bin/node -e /* work-gate.ts runBatch */ const { execFile } = require(\"node:child_process\");",
  "/usr/bin/node --import /home/agent/repos/x/register.ts --test /x/src/foo.test.ts",
  "zsh -c source /home/agent/.claude/shell-snapshots/snapshot-zsh-1760000000000-ab12cd.sh && gh pr list",
  "node /x/data.json /x/y/run.mjs", "bash /x/y/deploy.sh now", "python3 /x/tool.py --x", "node scripts/ci-health.ts", "node /x/a.test.ts.bak",
  "herdr server", "claude --model sonnet --effort high", "node", "",
];

test("#4148 residual: the rollup the wrapper writes carries each caller's SCRIPT, the one `callerScript` names, and `--per-hour --top` reads it", async () => {
  const rig = host();
  const hour = "2026-10-10T18";
  writeFileSync(rig.ledger, `${CALLERS.map((c, i) => written(`${hour}:${String(i).padStart(2, "0")}:00Z`, c)).join("\n")}\n`);
  const result = rig.run({ A11Y_GH_LEDGER_MAX_BYTES: "1", A11Y_GH_LEDGER_NOW: `${hour}:59:00Z`, LEDGER_CALLER: "node /x/src/trigger.ts" }, "", "pr", "list");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(rig.ledger, "utf8"), "", "POSITIVE CONTROL: the trim dropped every line, so the rollup is the only place the callers are");
  const rollup = parseRollup(readFileSync(rollupPathOf(rig.ledger), "utf8"));
  const expected = new Map<string, number>();
  for (const c of [...CALLERS, "node /x/src/trigger.ts"]) expected.set(callerScript(c), (expected.get(callerScript(c)) ?? 0) + 1);
  assert.deepEqual(new Map(rollup.map((row) => [row.caller, row.calls])), expected, "awk and `callerScript` name the same script for every shape of caller");
  assert.ok(rollup.every((row) => row.hour === hour && row.account === ACCOUNT && row.resource === "graphql" && row.floor === row.calls && row.read === 0));
  assert.equal(expected.get("work-gate.ts"), 3, "CONTROL: the shapes that carry the gate's name (past a preload, double-spaced, in an inline program) all land on it");
  const said = await readHours(rig.ledger, "--top", "2");
  assert.match(said, new RegExp(`^${hour}Z +${CALLERS.length + 1} calls +0 points read +${CALLERS.length + 1} floor points$`, "m"));
  assert.match(said, /^ +3 floor points \( +0 read\) +3 calls +work-gate\.ts$/m);
  assert.equal(said.split("\n").filter((line) => /^ {4}/.test(line)).length, 2, "--top 2 names two callers for the hour");
  assert.doesNotMatch(await readHours(rig.ledger), /work-gate/, "without --top the reading is the one it always was");
});

test("#4148 residual: a six-field rollup line is read as it always was, kept six fields by the next trim, and named for what it is: a caller nobody recorded", async () => {
  const rig = host();
  const old = `2026-10-10T17\t${ACCOUNT}\tgraphql\t400\t0\t400\n2026-10-10T17\t${ACCOUNT}\tcore\t7\t0\t0\n`;
  writeFileSync(rollupPathOf(rig.ledger), `${old}2026-10-10T17\t${ACCOUNT}\tgraphql\t40\t0\t40\twork-tick.ts\n`);
  assert.deepEqual(parseRollup(readFileSync(rollupPathOf(rig.ledger), "utf8")).map((r) => r.caller), [undefined, undefined, "work-tick.ts"]);
  writeFileSync(rig.ledger, `${written("2026-10-10T17:30:00Z", "node /x/src/work-tick.ts")}\n${written("2026-10-10T17:31:00Z", "node /x/src/work-tick.ts")}\n`);
  const result = rig.run({ A11Y_GH_LEDGER_MAX_BYTES: "1", A11Y_GH_LEDGER_NOW: "2026-10-10T17:40:00Z", LEDGER_CALLER: "node /x/src/work-tick.ts" }, "", "pr", "list");
  assert.equal(result.status, 0, result.stderr);
  const lines = readFileSync(rollupPathOf(rig.ledger), "utf8").split("\n").filter(Boolean).map((line) => line.split("\t"));
  assert.deepEqual(lines.filter((f) => f.length === 6).map((f) => f.slice(2).join(" ")).sort(), ["core 7 0 0", "graphql 400 0 400"], "the six-field lines are kept as they were");
  assert.deepEqual(lines.filter((f) => f.length === 7).map((f) => f.slice(2).join(" ")), ["graphql 43 0 43 work-tick.ts"], "and the caller's own row adds to its own row only");
  const rollup = parseRollup(readFileSync(rollupPathOf(rig.ledger), "utf8"));
  const [hour] = perHourCallers([], rollup, { account: ACCOUNT, resource: "graphql" });
  assert.deepEqual(hour.callers.map((c) => [c.caller, c.calls]), [[NO_CALLER, 400], ["work-tick.ts", 43]]);
  assert.deepEqual(perHour([], rollup, { account: ACCOUNT, resource: "graphql" }), [{ hour: "2026-10-10T17", calls: 443, read: 0, floor: 443 }], "the hour's total never depended on the caller");
  assert.match(await readHours(rig.ledger, "--account", ACCOUNT, "--resource", "graphql", "--top", "5"), /^ +400 floor points \( +0 read\) +400 calls +\(caller not recorded\)$/m);
});
