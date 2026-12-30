/** Tests of `worktree-claim.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { KEYED } from "../../packaging/multi-board/multi-board-claim.test.support.ts";
import type { RefusedClaim } from "../../packaging/multi-board/multi-board-claim.types.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { claimWithWorktree } from "./worktree-claim.ts";

afterEach(() => forgetActivation());

test("a11ign/a11ign#4737 item 3: a keyed claim whose worktree path or branch exists is REFUSED before any write, naming what exists", () => {
  const calls: string[][] = [];
  const run = ((command: string, commandArguments: string[]) => { calls.push([command, ...commandArguments]); return ""; }) as never;
  const claim = (() => { throw new Error("the claim must not run"); }) as never;
  const path = claimWithWorktree(575, "worker-agent-org-575", { branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575", run, claim,
    exists: (p: string) => p === "/clones/wt-agent-org-575", owner: () => "worker-agent-org-575", claimDeps: { tracker: { ...KEYED, board: { owner: "a11ign", number: 2 } } },
    clone: "/clones/agent-org", stamp: () => {} });
  assert.equal(path.claimed, false);
  assert.match((path as RefusedClaim).reason, /--worktree=\/clones\/wt-agent-org-575 ALREADY EXISTS.*Refusing before any write/);
  assert.deepEqual(calls.filter(([command, ...rest]) => command === "gh" || rest.includes("worktree") && rest.includes("add") || rest.includes("fetch")), [],
    "no gh call, no fetch and no `worktree add` happened");
  assert.ok(calls.every(([command, ...rest]) => command !== "git" || (rest[0] === "-C" && rest[1] === "/clones/agent-org")), "every git read named the keyed clone");
});
