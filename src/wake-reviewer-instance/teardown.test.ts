// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` and `herdr` here is a stub on PATH or an injected seam; nothing imported reaches the real one
/**
 * #2401: a reviewer instance ends when its pull request merges or closes, and its checkout goes with it. The standing panes
 * are never ended.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, chmodSync, existsSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewerPathsFrom } from "../wake/reviewer-tokens-and-checkouts.ts";
import { endFinishedReviewers } from "../wake/seat-reset.ts";
import { sparePathsFrom } from "../wake/session-endings.ts";
import { readReviewerRegistry } from "../work-gate/causes/org-health-reviewer-auth.ts";
import { hostFileWithoutStateDirectory } from "../lib/undeclared-host-fixture.ts";
import { agents, STUB_MODE, TICK_ENTRY, writeGitStub } from "./reviewer-instance-fixture.ts";
import type { TeardownRecord, TeardownSetup } from "./teardown.types.ts";

const T0 = Date.UTC(2026, 8, 24, 12, 0, 0);
const DEFAULT_LIVE: Record<string, string> = { "reviewer-9001": "idle" };

/**
 * Runs the teardown over a fake herdr and registry: an instance ends when its pull request merges or closes.
 * A label that names a pull request is an instance, so its workspace is ended when that pull request is no longer open, and the standing panes are never ended.
 * A registry entry whose name is a standing pane's is refused, since it names no pull request an instance could own.
 * @param setup the dependencies to replace, such as `prState` or `removeCheckout`
 * @param setup.live the herdr workspaces by label and agent status
 */
function teardown({ live = DEFAULT_LIVE, ...over }: TeardownSetup = {}) {
  const closed: string[] = [];
  const removed: string[] = [];
  const records: TeardownRecord[] = [];
  const warned: string[] = [];
  const run = (arguments_: string[]) => {
    const said = arguments_.join(" ");
    if (said.endsWith("workspace list")) {
      return JSON.stringify({ result: { workspaces: Object.entries(live).map(([label, agent_status], i) =>
        ({ label, agent_status, workspace_id: `wR${i}` })) } });
    }
    if (said.includes("workspace close")) closed.push(said);
    return "{}";
  };
  const dependencies = { registry: { "reviewer-9001": { spawnedAt: T0 } }, now: T0 + 3_600_000, run,
    prState: () => "closed" as string | null,
    removeCheckout: (session: string, pr: number) => { removed.push(`${session}:${pr}`); return null as string | null; },
    record: (record: object) => { records.push(record as TeardownRecord); },
    warn: (message: string) => { warned.push(message); }, ...over };
  const got = endFinishedReviewers(agents(live), dependencies as never);
  return { got, closed, removed, records, warned };
}

test("#2401 (2b): an idle instance whose pull request has MERGED OR CLOSED is ended, and the ending is one ledger line", () => {
  const { got, closed, records } = teardown();
  assert.deepEqual(got.ended, ["reviewer-9001"]);
  assert.deepEqual(closed, ["--session org workspace close wR0"]);
  assert.deepEqual(got.registry, {}, "and it leaves the registry");
  assert.deepEqual([records[0].session, records[0].pr, records[0].state, records[0].workspace],
    ["reviewer-9001", 9001, "closed", "closed"]);
});

test("#2401 CONTROL: an OPEN pull request's instance survives -- head-changing pushes re-review on the same one", () => {
  const { got, closed } = teardown({ prState: () => "open" });
  assert.deepEqual([got.ended, closed], [[], []]);
  assert.deepEqual(Object.keys(got.registry), ["reviewer-9001"]);
});

test("#2401 (7g): ENDING an instance REMOVES ITS CHECKOUT, after the workspace closes, and the ledger line says so", () => {
  const { got, removed, records } = teardown();
  assert.deepEqual(removed, ["reviewer-9001:9001"]);
  assert.equal(records[0].checkout, "removed");
  assert.deepEqual(got.ended, ["reviewer-9001"]);
  const kept = teardown({ prState: () => "open" });
  assert.deepEqual(kept.removed, [], "CONTROL: an open pull request's tree is not touched");
});

test("#2401 (7h): a tree that will NOT be removed leaves the instance REGISTERED and writes NO ending -- the next tick "
  + "finds the workspace gone and retries just the removal", () => {
  const stuck = teardown({ removeCheckout: () => "could not remove /reviews/reviewer-9001 (locked)" });
  assert.deepEqual([stuck.got.ended, stuck.records], [[], []]);
  assert.deepEqual(Object.keys(stuck.got.registry), ["reviewer-9001"]);
  assert.match(stuck.warned[0], /its checkout was not removed \(could not remove \/reviews\/reviewer-9001 \(locked\)\) -- retried next tick/);
  const retry = teardown({ live: {} });
  assert.deepEqual([retry.closed, retry.removed, retry.records[0].workspace], [[], ["reviewer-9001:9001"], "already gone"]);
});

test("#2401: a WORKING instance is left until it is between turns, and an unreadable state ends nothing, said", () => {
  assert.deepEqual(teardown({ live: { "reviewer-9001": "working" } }).closed, []);
  const unread = teardown({ prState: () => null });
  assert.deepEqual([unread.got.ended, unread.closed], [[], []]);
  assert.match(unread.warned[0], /could not read PR #9001's state -- leaving "reviewer-9001" running/);
});

test("#2401: a workspace that will not close is left, said and retried -- no ledger line for an ending that did not happen", () => {
  const { got, records, warned } = teardown({
    run: (arguments_: string[]) => {
      if (arguments_.join(" ").endsWith("workspace list")) {
        return JSON.stringify({ result: { workspaces: [{ label: "reviewer-9001", workspace_id: "wR0", agent_status: "idle" }] } });
      }
      throw new Error("herdr: refused\nstack");
    },
  });
  assert.deepEqual([got.ended, records], [[], []]);
  assert.match(warned[0], /could not be closed \(herdr: refused\) -- retried next tick/);
});

test("#2401 (6): THE STANDING PANES ARE NEVER ENDED -- a merged PR 2, a merged PR 1 and a `reviewer` label "
  + "close nothing (cutover is `ceo`'s)", () => {
  const { got, closed } = teardown({ registry: {}, live: { reviewer: "idle", "reviewer-1": "idle", "reviewer-2": "idle" } });
  assert.deepEqual([got.ended, closed], [[], []], "a standing pane's name is not an instance's");
  const stray = teardown({ registry: { "reviewer-2": { spawnedAt: T0 } }, live: { "reviewer-2": "idle" } });
  assert.deepEqual([stray.got.ended, stray.closed], [[], []]);
});

test("#2401 THE TICK: a QUIET gate still ends a finished reviewer instance, and never closes the standing pair", () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-tick-reviewer-"));
  try {
    assertQuietGateEndsInstance(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertQuietGateEndsInstance(directory: string) {
  const ledger = join(directory, "wake-ledger");
  const log = join(directory, "herdr-calls");
  writeFileSync(join(directory, "herdr"), "#!/bin/sh\necho \"$*\" >> " + log + "\ncase \"$*\" in\n  *'workspace list') printf '%s' "
    + `'{"result":{"workspaces":[{"label":"reviewer-9001","workspace_id":"wR","agent_status":"idle"},`
    + `{"label":"reviewer","workspace_id":"w7","agent_status":"idle"},`
    + `{"label":"reviewer-2","workspace_id":"wA","agent_status":"idle"}]}}'`
    + " ;;\n  *) : ;;\nesac\n");
  writeFileSync(join(directory, "gh"), "#!/bin/sh\ncase \"$*\" in\n  \"issue list\"*) printf '%s' '[]' ;;\n"
    + "  *'pulls/9001'*) printf '%s' 'closed' ;;\n  *) exit 1 ;;\nesac\n");
  chmodSync(join(directory, "herdr"), STUB_MODE);
  chmodSync(join(directory, "gh"), STUB_MODE);
  writeGitStub(directory);
  const tree = join(directory, "reviews", "reviewer-9001");
  mkdirSync(tree, { recursive: true });
  writeFileSync(reviewerPathsFrom(ledger).registry, JSON.stringify({ "reviewer-9001": { spawnedAt: T0 } }));
  const ran = spawnSync(process.execPath, [TICK_ENTRY, `--ledger=${ledger}`], { encoding: "utf8",
    env: { ...process.env, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${directory}:${process.env.PATH ?? ""}` } });

  const calls = readFileSync(log, "utf8");
  assert.match(calls, /workspace close wR/, `the tick closed the finished instance; got ${ran.stderr}`);
  assert.doesNotMatch(calls, /workspace close w7|workspace close wA/, "the standing pair stay running");
  assert.match(ran.stderr, /ENDED reviewer-9001: its pull request is no longer open/);
  assert.deepEqual(readReviewerRegistry(reviewerPathsFrom(ledger).registry), {});
  assert.equal(existsSync(tree), false, "and its CHECKOUT was removed with it");
  assert.match(readFileSync(join(directory, "git-calls"), "utf8"), /update-ref -d refs\/review\/pr-9001/, "and its private ref");
  assert.equal(existsSync(sparePathsFrom(ledger).cycles), false, "and no `spare-cycles` line was written");
}
