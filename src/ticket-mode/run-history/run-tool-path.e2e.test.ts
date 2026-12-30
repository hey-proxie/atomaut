/**
 * The command a run is told to call the tool by works from its start to its end, over updates that remove old versions (HEY-597).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { currentLink } from "../../install/tool-copy/tool-versions.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { ticketFolder } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import { approve } from "../queue/queue-transitions.ts";
import { briefOf, commandIn, DRAFT, endRun, installedTool, keepSession } from "./run-tool-path.test.support.ts";
import type { Made, ToolWords } from "./run-tool-path.types.ts";

/** What `pr:open` prints when `node` runs it from `bin`: the `bin.ts` node ran, and the command. */
function runPrOpen([node, bin]: ToolWords): string {
  assert.equal(node, process.execPath, "the command is run by the host's node");
  return execFileSync(process.execPath, [bin, "pr:open"], { encoding: "utf8" }).trim();
}

const hookBinIn = (made: Made, key: string): string => {
  const file = join(ticketFolder(made.settings, key), ".claude", "settings.local.json");
  const settings = JSON.parse(readFileSync(file, "utf8"));
  return settings.hooks.Stop[0].hooks[0].args[0];
};

/** NBF-1's work run in `made` has ended with a pull request, and its feedback round starts on an instance whose `hook` is that of the version `current` now names. */
async function startFeedbackRound(made: Made, hook: PoolDependencies["hook"]) {
  made.store.set(approve(made.store.get(), "NBF-1", 200));
  made.status.set("t-nbf-2", "working");
  const after = made.restart({ hook });
  await after.reconcile();
  await after.tick();
}

test("HEY-597: a run's command works after two updates", async () => {
  const { binOf, hookNow, update } = installedTool();
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], hook: hookNow() });
  await made.pool.tick();
  const first = commandIn(briefOf(made, "NBF-1"), "pr:open");
  const live = commandIn(briefOf(made, "NBF-2"), "pr:open");
  const liveHook = hookBinIn(made, "NBF-2");
  keepSession(made, "NBF-1");
  await endRun(made, "NBF-1", DRAFT);
  update(made, 1);
  await startFeedbackRound(made, hookNow());
  update(made, 2);

  assert.equal(made.entry("NBF-1").toolVersion, "v0.2.0", "POSITIVE CONTROL: the feedback round is on the second version");
  const newest = `${binOf(2)} pr:open`;
  assert.equal(runPrOpen(first), newest, "the first brief's command runs the newest version");
  assert.equal(runPrOpen(live), newest, "and so does that of a run live across both updates");
  assert.equal(existsSync(liveHook), true, "whose hooks still name a folder that is there");
});

test("HEY-597: a version no run uses is still removed", async () => {
  const { tool, hookNow, update } = installedTool();
  const made = poolFixture({ hook: hookNow() });
  await made.pool.tick();
  keepSession(made, "NBF-1");
  await endRun(made, "NBF-1", DRAFT);
  update(made, 1);
  made.store.set(approve(made.store.get(), "NBF-1", 200));
  const after = made.restart({ hook: hookNow() });
  await after.reconcile();
  await after.tick();
  assert.deepEqual(update(made, 2), ["v0.1.0"]);
  assert.equal(existsSync(join(tool, "versions", "v0.1.0")), false);
});

test("HEY-597: a run briefed before this release keeps its folder while live, and its feedback brief states a command that runs", async () => {
  const { binOf, hookNow, update } = installedTool();
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], hook: hookNow() });
  await made.pool.tick();
  const old: ToolWords = [process.execPath, binOf(0)];
  keepSession(made, "NBF-1");
  update(made, 1);
  update(made, 2);
  assert.equal(runPrOpen(old), `${old[1]} pr:open`, "a live run's versioned command still runs across the updates");

  await endRun(made, "NBF-1", DRAFT);
  await endRun(made, "NBF-2", DRAFT);
  await made.pool.close("NBF-1");
  await made.pool.close("NBF-2");
  update(made, 2);
  assert.equal(existsSync(old[1]), false, "POSITIVE CONTROL: once no run holds it, the old folder goes");
  await startFeedbackRound(made, hookNow());
  const restated = commandIn(briefOf(made, "NBF-1"), "pr:open edit");
  assert.equal(runPrOpen(restated), `${binOf(2)} pr:open`);
});

/** A copy of this tool under `tool/versions/<tag>/` with `current` on it, which is where a host runs it from. */
function copiedIntoVersionFolder(): string {
  const root = join(temporaryDirectory("ticket-tool-hook-"), "tool", "versions", "v0.1.0");
  const checkout = fileURLToPath(new URL("../../../", import.meta.url));
  mkdirSync(root, { recursive: true });
  for (const part of ["src", "plugins", "package.json"]) cpSync(join(checkout, part), join(root, part), { recursive: true, filter: (source) => !source.includes("node_modules") });
  symlinkSync(realpathSync(join(checkout, "node_modules")), join(root, "node_modules"));
  const tool = dirname(dirname(root));
  symlinkSync(join("versions", "v0.1.0"), currentLink(tool));
  return root;
}

test("HEY-597: what the hook says to a run names no version folder, at a refusal or a send-back", () => {
  const bin = join(copiedIntoVersionFolder(), "src", "bin.ts");
  const ticketDirectory = temporaryDirectory("ticket-hook-dir-");
  writeFileSync(join(ticketDirectory, "brief.md"), "# brief\n");
  const hook = (event: string, input: Record<string, unknown>) =>
    spawnSync(process.execPath, [bin, "ticket:hook", event, ticketDirectory], { input: JSON.stringify(input), encoding: "utf8" });
  const refused = hook("pre-tool-use", { tool_name: "Bash", tool_input: { command: "gh pr ready 5" } });
  const sentBack = hook("stop", {});

  assert.equal(refused.status, 2, refused.stderr);
  assert.match(refused.stderr, /the person's/);
  assert.match(`${sentBack.stdout}${sentBack.stderr}`, /outcome\.json/, "POSITIVE CONTROL: the run is sent back to write its outcome");
  for (const said of [refused, sentBack]) assert.doesNotMatch(`${said.stdout}${said.stderr}`, /tool\/versions\//);
});

test("HEY-597: what a local review reads after it starts is named through `current`, so it outlives the folder its command started in", () => {
  const root = copiedIntoVersionFolder();
  const moduleAt = (...parts: string[]) => join(root, "src", ...parts);
  const review = moduleAt("review", "review-eval", "reviewer.ts");
  const hook = moduleAt("ticket-mode", "reviewer-gate", "refused-calls", "search-hook.ts");
  const script = `
    const { SKILL_SOURCE } = await import("${review}");
    const { codexHookCommand } = await import("${hook}");
    console.log(SKILL_SOURCE);
    console.log(codexHookCommand({ guarded: [], siblings: [] }));
  `;
  const said = execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });

  assert.match(said, /\/tool\/current\/src\/skills\/row-review\/\n/);
  assert.match(said, /\/tool\/current\/src\/bin\.ts/);
  assert.doesNotMatch(said, /tool\/versions\//);
});
