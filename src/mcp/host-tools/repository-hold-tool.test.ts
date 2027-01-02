/**
 * HEY-109: release_repo clears the board's hold on a repository through the board's own route
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import type { Routes } from "../board/fake-board.test.support.types.ts";
import type { ToolInputSchema } from "../index.types.ts";
import { repositoryHoldTools } from "./repository-hold-tool.ts";

const ROUTES: Routes = { "POST /api/repo-holds/agent-org/release": { entries: [] } };

async function call(arguments_: Record<string, unknown>, routes: Routes = ROUTES) {
  const board = fakeBoard(routes);
  const [tool] = repositoryHoldTools({ board });
  return { tool, ...(await tool.call(arguments_)), calls: board.calls };
}

test("HEY-109: a confirmed release posts the repository's route and says its queued runs may start again", async () => {
  const { text, isError, calls } = await call({ repo: "agent-org", confirm: true });
  assert.deepEqual({ text, isError, calls }, { text: "released agent-org: its queued runs may start again", isError: undefined, calls: [{ method: "POST", path: "/api/repo-holds/agent-org/release", body: {} }] });
});

testEach("without confirm: true, or with a repo that is no clone key, the board is sent nothing", [
  { name: "no confirm", args: { repo: "agent-org" }, text: "refused: releasing agent-org needs confirm: true, so it is never done by a default or a guess" },
  { name: "confirm: false", args: { repo: "agent-org", confirm: false }, text: "refused: releasing agent-org needs confirm: true, so it is never done by a default or a guess" },
  { name: "a path", args: { repo: "../agent-org", confirm: true }, text: "repo must be a clone key, such as agent-org" },
  { name: "no repo", args: { confirm: true }, text: "repo must be a non-empty string" },
], async ({ args: arguments_, text }) => {
  const answer = await call(arguments_);
  assert.deepEqual({ text: answer.text, isError: answer.isError, calls: answer.calls }, { text, isError: true, calls: [] });
});

test("HEY-109: the board's refusal, such as a transfer whose origin still names the moved repository, is the tool's answer unchanged", async () => {
  const error = "agent-org's origin still names a11ign/agent-org, which GitHub moved to hey-proxie/atomaut: point the clone's origin at it first";
  const answer = await call({ repo: "agent-org", confirm: true }, { "POST /api/repo-holds/agent-org/release": () => [409, { error }] });
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text: error, isError: true });
});

test("HEY-109: a repository the board does not hold is the board's 404, unchanged", async () => {
  const answer = await call({ repo: "agent-org", confirm: true }, { "POST /api/repo-holds/agent-org/release": () => [404, { error: "atomaut is not held" }] });
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text: "atomaut is not held", isError: true });
});

test("HEY-705: the tool says a repository no longer in the host file's clones is released whatever its hold", async () => {
  const { tool } = await call({});
  assert.match(tool.description ?? "", /no longer in the host file's clones is released whatever its hold/);
});

test("HEY-109: the tool changes the board without stopping or removing work, and its input requires the repo and confirm", async () => {
  const { tool } = await call({});
  assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: false, openWorldHint: false });
  assert.deepEqual((tool.inputSchema as ToolInputSchema).required, ["repo", "confirm"]);
});
