// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the fake in memory; nothing is run
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { UnqueuedPull } from "../../plugins/contracts/code-host-unqueued.types.ts";
import { mcpRoutes } from "../board-routes/mcp-routes.ts";
import { unqueuedRoute } from "./unqueued-route.ts";

const pull = (failedJobs: readonly string[] | null): UnqueuedPull => ({
  url: "https://github.com/o/r/pull/1", repository: "o/r", number: 1, title: "t", author: "a", draft: false, holds: [], head: "h", armed: false, uncheckedSince: null, removal: { at: "2026-12-25T06:12:23Z", reason: "failed_checks", by: null, headMoved: false, failedJobs },
});

test("HEY-396: the route is served, and leaves the roll-up gate out only when another job is named", async () => {
  const codeHost = createFakeCodeHost();
  codeHost.unqueued.set("o/r", [pull(["lint", "gate"]), pull(["gate"]), pull(null)]);
  const deps = { codeHost, repositories: async () => ["o/r"], now: () => Date.parse("2026-12-25T07:00:00Z") } as unknown as Parameters<typeof mcpRoutes>[0];
  const [status, answer] = (await mcpRoutes(deps, { method: "GET", path: "/api/pulls/unqueued", body: {} }))!;
  assert.equal(status, 200);
  const { repositories } = answer as { repositories: { pulls: UnqueuedPull[] }[] };
  assert.deepEqual(repositories[0]!.pulls.map((each) => each.removal!.failedJobs), [["lint"], ["gate"], null]);
});

test("HEY-396: the route refuses a code host without the read (400), and says an unread list (503) for no repositories and a host that could not be asked", async () => {
  const repositories = async () => ["o/r"];
  const without = { ...createFakeCodeHost(), readApprovedUnqueued: undefined };
  assert.equal((await unqueuedRoute({ now: Date.now, codeHost: without, repositories }))[0], 400);
  assert.equal((await unqueuedRoute({ now: Date.now, codeHost: createFakeCodeHost(), repositories: async () => [] }))[0], 503);
  const unasked = { ...createFakeCodeHost(), readApprovedUnqueued: async () => null };
  assert.equal((await unqueuedRoute({ now: Date.now, codeHost: unasked, repositories }))[0], 503);
});
