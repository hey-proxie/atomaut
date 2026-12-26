/**
 * The host file names the copied project as the recorded one, and ATOMAUT_HOST is set before the tool is imported with `await import` below.
 * A spawn is refused before the claim when the engineer brief is missing at its absolute path in the project.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `git`, `row-claim` and `herdr` call here is an injected seam (the claim's `exec`, the pane's `run`), and the row the refusal is written on is the fake code host's; nothing imported reaches the real one
import { test, after, afterEach } from "node:test";
import type { LabelledAgent } from "../../index.types.ts";
import type { ToolchainGate } from "../../wake/pull-request-spawn-orders.ts";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRATCH = mkdtempSync(join(tmpdir(), "wake-worktree-toolchain-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
writeFileSync(join(PROJECT, ".agent-org", "roles", "engineer.md"), "# engineer brief (a fixture's one line)\n");
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }], clones: { "agent-org": "/clones/agent-org" },
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { deliver, HOST_REPOS } = await import("../../wake/fyi-queue.ts");
const { spawnClaimer, isRebuildCheckOn, worktreeToolchainReason, sayToolchainRefusal, REBUILD_CHECK_SWITCH } = await import("../../wake/release-line-and-seats.ts");
const { startedPanes } = await import("../started-programs/started-pane.ts");
const { forgetActivation, substituteCodeHost } = await import("../../plugins/active.ts");
const { createFakeCodeHost } = await import("../../plugins/fakes/code-host.ts");
const { fakeRow } = await import("../../plugins/fakes/code-host-rows.ts");

afterEach(() => forgetActivation());
/** The row the tier check reads: an ordinary one, so the claim never reaches the real `gh` for its labels (`readRowForTier`'s default). */
const ORDINARY_ROW = () => ({ labels: [], body: "", title: "" });

const ROW = 1169;
const ORDER = {
  session: "engineers",
  cause: "ready-row-unclaimed",
  causeKey: `engineers/ready-row-unclaimed/${ROW}`,
  title: "Rebuilt worktrees wait for typescript",
  prompt: `Ready row #${ROW} is unclaimed. Claim it with \`--session=<you>\`. <launch-directory>`,
};
const ROLE = "worker-4";
const ROW_DIR = `${HOST_REPOS}/wt-${ROW}`;
const TYPESCRIPT = `${ROW_DIR}/node_modules/typescript/package.json`;
const NOBODY: LabelledAgent[] = [];

/**
 * The claimed row spawned over a tree with a package.json, and a claim install line when `install` is given: the host, the herdr fake, what the row writer got, and the spawn's result.
 * @param install the install outcome the claim's STARTED line carries, when the claim ran one
 */
function spawnOverClaim(install?: string) {
  const host = fakeHost([`${ROW_DIR}/package.json`], install);
  const herdr = fakeHerdr();
  const written: string[] = [];
  const got = spawn(host, herdr, gateOver(host, written));
  return { host, herdr, written, got };
}

/**
 * A host whose claim lands the row and creates `ROW_DIR`, and whose `git` answers as a clean tree. `existing` is what the filesystem holds before the spawn:
 * the claimed tree's `package.json`, and optionally its resolved `typescript`. An absent `typescript` is what `existsSync` reports for a dangling `node_modules` link.
 * @param existing the paths the filesystem holds before the spawn
 * @param install the install outcome the claim's STARTED line carries, when the claim ran one
 */
function fakeHost(existing: string[], install?: string) {
  const fs = new Set(existing);
  const events: string[] = [];
  const exec = (command: string, commandArguments: string[]) => {
    events.push(`${command} ${commandArguments.join(" ")}`);
    if (command === "git") return gitAnswer(fs, commandArguments);
    if (commandArguments[1] === "claim") return claimedAnswer(fs, install);
    fs.delete(ROW_DIR);
    return { status: 0, output: `DECLINED -- #${ROW} is unclaimed again\n` };
  };
  return { exec, events, exists: (path: string) => fs.has(path) };
}

function gitAnswer(fs: Set<string>, commandArguments: string[]) {
  if (commandArguments[0] === "worktree") fs.add(commandArguments[3]);
  else if (commandArguments[0] === "symbolic-ref") return { status: 1, output: "" };
  return { status: 0, output: "" };
}

function claimedAnswer(fs: Set<string>, install: string | undefined) {
  fs.add(ROW_DIR);
  const suffix = install === undefined ? "" : ` / ${install}`;
  return { status: 0, output: `STARTED -- #${ROW} is now in-progress / session:${ROLE} / worktree ${ROW_DIR}${suffix}\n` };
}

/**
 * The gate as production wires it, over the fake host's filesystem: the question the real check asks, answered by the fake's `exists`.
 * @param host the fake host whose filesystem answers the check
 * @param written where a refused reason is written, one entry per refusal
 */
function gateOver(host: ReturnType<typeof fakeHost>, written: string[]): ToolchainGate {
  return {
    reason: (tree, install) => worktreeToolchainReason(tree, { exists: host.exists, install }),
    refused: (_order, reason) => { written.push(reason); },
  };
}

/** A recording herdr that answers `workspace create` as the live org does. */
function fakeHerdr() {
  const calls: string[] = [];
  const pane = startedPanes();
  const run = (commandArguments: string[]) => {
    const line = commandArguments.join(" ");
    calls.push(line);
    const answered = pane(commandArguments);
    if (answered !== null) return answered;
    if (line.includes("workspace create")) {
      return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
    }
    return "{}";
  };
  return { calls, run };
}

function spawn(host: ReturnType<typeof fakeHost>, herdr: ReturnType<typeof fakeHerdr>, toolchain?: ToolchainGate) {
  return deliver([ORDER], { agents: NOBODY, roster: [ROLE] }, {
    run: herdr.run,
    claimer: spawnClaimer({ exec: host.exec, exists: host.exists, readRow: ORDINARY_ROW }),
    toolchain,
    registerSpawn: () => {},
    record: () => {},
  });
}

const noGh = (commandArguments: string[]): string => { throw new Error(`the fake code host acts on its own state: no gh is run for ${commandArguments.join(" ")}`); };

test("#1169 REFUSAL: a claimed tree whose node_modules resolves no typescript is not handed to its worker; the refusal names it, the claim is released, no pane opens", () => {
  const { host, herdr, written, got } = spawnOverClaim();

  assert.deepEqual(got.sent, [], JSON.stringify(got));
  assert.equal(got.refused.length, 1, JSON.stringify(got));
  assert.match(got.refused[0], /no spawn: `typescript` does not resolve from .*node_modules: /, JSON.stringify(got));
  assert.equal(written.length, 1, "the refusal is handed to the row writer once");
  assert.match(written[0], /`typescript` does not resolve from/);
  assert.deepEqual(herdr.calls.filter((c) => c.includes("workspace create")), [], "no pane is opened in the tree");
  assert.ok(host.events.some((event) => event.includes("row-claim.ts decline")), `the claim is released: ${host.events.join(" | ")}`);
});

test("#1169 OFF: with no gate passed (`worktree.rebuildCheck` off), the same tree starts its worker, as today", () => {
  const host = fakeHost([`${ROW_DIR}/package.json`]);
  const herdr = fakeHerdr();
  const got = spawn(host, herdr, undefined);

  assert.deepEqual(got.sent, [`${ROLE} <- ${ORDER.causeKey} (STARTED sonnet/high)`], JSON.stringify(got));
  assert.equal(herdr.calls.filter((c) => c.includes("workspace create")).length, 1, "the pane is opened, as before");
  assert.ok(host.events.every((event) => !event.includes("row-claim.ts decline")), "and the claim is kept");
});

test("#1169 POSITIVE CONTROL: with typescript resolved from the claimed tree, the gate passes and the worker starts", () => {
  const host = fakeHost([`${ROW_DIR}/package.json`, TYPESCRIPT]);
  const herdr = fakeHerdr();
  const written: string[] = [];
  const got = spawn(host, herdr, gateOver(host, written));

  assert.deepEqual(got.sent, [`${ROLE} <- ${ORDER.causeKey} (STARTED sonnet/high)`], JSON.stringify(got));
  assert.deepEqual(written, [], "nothing is refused, so nothing is written on the row");
});

test("#1169 the refusal is written on the row once for its cause, and not again on the next tick", () => {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.rows.set(ROW, fakeRow(world, ROW, { labels: ["ready"] }));
  substituteCodeHost(host);
  const write = sayToolchainRefusal({ run: noGh, post: noGh, warn: (line) => { throw new Error(line); } });
  const reason = "`typescript` does not resolve from /x/node_modules";
  const comments = () => world.rows.get(ROW)!.comments.map((comment) => comment.body);

  write(ORDER, reason);
  assert.equal(comments().length, 1, "the first refusal is written");
  assert.match(comments()[0], /^<!-- worktree-not-ready:1169:[0-9a-f]{8} -->\n/, "the body opens with the marker");
  assert.match(comments()[0], /NOT started this tick: its worktree is not ready for a worker\.\*\* `typescript` does not resolve/);

  write(ORDER, reason);
  assert.equal(comments().length, 1, "no second comment for the same cause");

  write(ORDER, "`typescript` does not resolve from /y/node_modules");
  assert.equal(comments().length, 2, "a different cause is written");
});

test("#1169 a real `node_modules` link that resolves nothing is named on disk; a tree with typescript, or with no package.json, is not refused", () => {
  const dangling = join(SCRATCH, "dangling-tree");
  mkdirSync(dangling);
  writeFileSync(join(dangling, "package.json"), "{}");
  symlinkSync(join(SCRATCH, "no-such-install"), join(dangling, "node_modules"));
  assert.equal(existsSync(join(dangling, "node_modules")), false, "existsSync reads the dangling link as absent");
  assert.match(worktreeToolchainReason(dangling) ?? "", /^`typescript` does not resolve from .*node_modules: /);

  const installed = join(SCRATCH, "installed-tree");
  mkdirSync(join(installed, "node_modules", "typescript"), { recursive: true });
  writeFileSync(join(installed, "package.json"), "{}");
  writeFileSync(join(installed, "node_modules", "typescript", "package.json"), "{}");
  assert.equal(worktreeToolchainReason(installed), null);

  const bare = join(SCRATCH, "bare-tree");
  mkdirSync(bare);
  assert.equal(worktreeToolchainReason(bare), null, "no package.json, no toolchain to resolve");
});

test("#1169 (agent-org#1265) a refusal names the claim's install when it failed: `install failed: <first error line>` is in the reason and on the row", () => {
  const line = "install failed: ERR_PNPM_FETCH_404 GET https://registry.example/typescript: Not Found";
  const { host, written, got } = spawnOverClaim(line);

  assert.deepEqual(got.sent, [], JSON.stringify(got));
  assert.equal(got.refused.length, 1, JSON.stringify(got));
  assert.ok(got.refused[0].includes(`the claim's install: ${line}`), `the refusal carries the install line: ${JSON.stringify(got)}`);
  assert.ok(written[0].includes(`the claim's install: ${line}`), `the row carries the install line: ${written[0]}`);
  assert.ok(host.events.some((event) => event.includes("row-claim.ts decline")), `the claim is still released: ${host.events.join(" | ")}`);
});

test("#1169 (agent-org#1265) a refusal says `no install ran` when the claim's STARTED line carries no install outcome", () => {
  const { written, got } = spawnOverClaim();

  assert.equal(got.refused.length, 1, JSON.stringify(got));
  assert.ok(got.refused[0].includes("the claim's install: no install ran"), `the refusal says no install ran: ${JSON.stringify(got)}`);
  assert.ok(written[0].includes("the claim's install: no install ran"), `the row says no install ran: ${written[0]}`);
});

test("#1169 `worktree.rebuildCheck` is read from decisions.json and is OFF unless it is `true`", () => {
  const file = join(SCRATCH, "decisions.json");
  assert.equal(REBUILD_CHECK_SWITCH, "worktree.rebuildCheck");
  assert.equal(isRebuildCheckOn(file), false, "an absent file is OFF");
  writeFileSync(file, JSON.stringify({ [REBUILD_CHECK_SWITCH]: false }));
  assert.equal(isRebuildCheckOn(file), false, "false is OFF");
  writeFileSync(file, JSON.stringify({ [REBUILD_CHECK_SWITCH]: true }));
  assert.equal(isRebuildCheckOn(file), true, "true is ON");
});
