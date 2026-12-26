// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh`, `git` and `herdr` here is answered in this process; nothing reaches GitHub
/** A whole tick over a finished reviewer instance, its gate quiet: the real roster read and tidy run, in this process. The home is set before anything is imported, since the checkouts' root is read from it then. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { hostFileWithoutStateDirectory } from "../lib/stand-ins/undeclared-host-fixture.ts";
import { answeringProgramsSync } from "../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";

const home = temporaryDirectory("wake-tick-reviewer-");
Object.assign(process.env, { HOME: home, ATOMAUT_HOST: hostFileWithoutStateDirectory() });
const { tickWithConfiguredHost } = await import("../work-tick-cost/tick-in-process.test.support.ts");
const { PROCESS_HANDS } = await import("../work-tick-program.ts");
const { reviewerPathsFrom } = await import("../wake/reviewer-tokens-and-checkouts.ts");
const { sparePathsFrom } = await import("../wake/session-endings.ts");
const { readReviewerRegistry } = await import("../work-gate/causes/org-health-reviewer-auth.ts");

const T0 = Date.UTC(2026, 8, 24, 12, 0, 0);
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const WORKSPACES = JSON.stringify({ result: { workspaces: [["reviewer-9001", "wR"], ["reviewer", "w7"], ["reviewer-2", "wA"]]
  .map(([label, workspace_id]) => ({ label, workspace_id, agent_status: "idle" })) } });

/**
 * A `herdr` listing the instance and the standing pair, a `gh` whose pull request 9001 is closed, and a `git` that removes the tree it is told to. Every call is noted in `calls`.
 * @param calls where each call is noted, the program first
 */
const programs = (calls: string[]): StandIn => ({ file, args }) => {
  const name = basename(file);
  const said = args.join(" ");
  calls.push(`${name} ${said}`);
  if (name === "herdr") return { stdout: said.endsWith("workspace list") ? WORKSPACES : "" };
  if (name === "gh") return ghSaid(said);
  return name === "git" ? gitSaid(args) : { status: 1 };
};

function ghSaid(said: string) {
  if (said.startsWith("issue list")) return { stdout: "[]" };
  return said.includes("pulls/9001") ? { stdout: "closed" } : { status: 1 };
}

function gitSaid(arguments_: string[]) {
  if (arguments_.includes("rev-parse")) return { stdout: `${HEAD}\n` };
  if (arguments_.includes("worktree") && arguments_.includes("remove")) rmSync(arguments_.at(-1)!, { recursive: true, force: true });
  return { stdout: "" };
}

test("#2401 THE TICK: a QUIET gate still ends a finished reviewer instance, and never closes the standing pair", () => {
  const ledger = join(home, "ledger.jsonl");
  const tree = join(home, "reviews", "reviewer-9001");
  mkdirSync(tree, { recursive: true });
  writeFileSync(reviewerPathsFrom(ledger).registry, JSON.stringify({ "reviewer-9001": { spawnedAt: T0 } }));
  const calls: string[] = [];
  const ran = answeringProgramsSync(programs(calls), () => tickWithConfiguredHost(home, { hands: { agents: PROCESS_HANDS.agents, tidy: PROCESS_HANDS.tidy } }));

  const said = calls.join("\n");
  assert.equal(calls.filter((call) => call.startsWith("gh ") && call.includes("pulls/9001")).length, 1, `the pull request's state is asked once: ${said}`);
  assert.match(said, /workspace close wR/, `the tick closed the finished instance; got ${ran.stderr}`);
  assert.doesNotMatch(said, /workspace close w7|workspace close wA/, "the standing pair stay running");
  assert.match(ran.stderr, /ENDED reviewer-9001: its pull request is no longer open/);
  assert.deepEqual(readReviewerRegistry(reviewerPathsFrom(ledger).registry), {});
  assert.equal(existsSync(tree), false, "and its CHECKOUT was removed with it");
  assert.match(said, /git .*update-ref -d refs\/review\/pr-9001/, "and its private ref");
  assert.equal(existsSync(sparePathsFrom(ledger).cycles), false, "and no `spare-cycles` line was written");
});
