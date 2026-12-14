// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- builds brief text from values; nothing here reaches `gh`, `herdr` or `git`
/**
 * HEY-74: a worker keeps the live `AGENT_ORG_HOST`, so its brief says why, and how to run tests with it set.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { WORKER_NOTES } from "../install/house-notes.ts";
import { LIVE_HOST_RULE } from "./live-host-rule.ts";
import { TICKET_ENV } from "./worktree-command.ts";
import { briefText } from "./worker-files.ts";

const brief = () => briefText({
  ticket: { key: "ENG-1", title: "t", url: "https://linear.app/x/ENG-1", branch: "me/eng-1", description: "d" } as Parameters<typeof briefText>[0]["ticket"],
  attachments: [], connectors: [], clones: { tool: "/src/tool" }, folder: "/w/ENG-1", repo: null, worktreeCommand: "agent-org ticket:worktree", prOpenCommand: "agent-org pr:open", ticketDir: "/t/ENG-1",
});

test("the worker brief and the shipped house notes both carry the rule", () => {
  assert.ok(brief().includes(LIVE_HOST_RULE));
  assert.ok(WORKER_NOTES.includes(LIVE_HOST_RULE));
});

test("the rule says why the variable is there, and names the runner and the preload form for running tests", () => {
  assert.ok(LIVE_HOST_RULE.includes("the board cannot take it out of a run's shell"));
  assert.ok(LIVE_HOST_RULE.includes(`\`${TICKET_ENV.host}\``));
  assert.match(LIVE_HOST_RULE, /only through its own runner \(agent-org's lays a fixture host and ignores yours\)/);
  assert.ok(LIVE_HOST_RULE.includes("`node --import ./src/test-host-setup.ts --test <file>`"));
});
