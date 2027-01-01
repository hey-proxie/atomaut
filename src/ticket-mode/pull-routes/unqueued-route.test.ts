import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { UnqueuedPull } from "../../plugins/contracts/code-host-unqueued.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { mcpRoutes } from "../board-routes/mcp-routes.ts";
import { changeQueueReturn } from "../queue-returns/store.ts";
import { unqueuedRoute } from "./unqueued-route.ts";
import type { ToldPull, UnqueuedReadAnswer } from "./unqueued-route.types.ts";

const pull = (failedJobs: readonly string[] | null): UnqueuedPull => ({
  url: "https://github.com/o/r/pull/1", repository: "o/r", number: 1, title: "t", author: "a", draft: false, holds: [], head: "h", armed: false, uncheckedSince: null, removal: { at: "2026-12-25T06:12:23Z", reason: "failed_checks", by: null, headMoved: false, failedJobs },
});

const oneRepository = async () => ["o/r"];

test("HEY-396: the route is served, and leaves the roll-up gate out only when another job is named", async () => {
  const codeHost = createFakeCodeHost();
  codeHost.unqueued.set("o/r", [pull(["lint", "gate"]), pull(["gate"]), pull(null)]);
  const dependencies = { codeHost, repositories: async () => ["o/r"], now: () => Date.parse("2026-12-25T07:00:00Z") } as unknown as Parameters<typeof mcpRoutes>[0];
  const [status, answer] = present(await mcpRoutes(dependencies, { method: "GET", path: "/api/pulls/unqueued", body: {} }), "the answer of the unqueued route");
  assert.equal(status, 200);
  const { repositories } = answer as UnqueuedReadAnswer;
  assert.deepEqual(repositories[0].pulls.map((each) => present(each.removal, "the removal of each unqueued pull").failedJobs), [["lint"], ["gate"], null]);
});

test("HEY-396: the route refuses a code host without the read (400), and says an unread list (503) for no repositories and a host that could not be asked", async () => {
  const without = { ...createFakeCodeHost(), readApprovedUnqueued: undefined };
  const [withoutStatus] = await unqueuedRoute({ now: Date.now, codeHost: without, repositories: oneRepository });
  assert.equal(withoutStatus, 400);
  const [noRepositoriesStatus] = await unqueuedRoute({ now: Date.now, codeHost: createFakeCodeHost(), repositories: async () => [] });
  assert.equal(noRepositoriesStatus, 503);
  const unasked = { ...createFakeCodeHost(), readApprovedUnqueued: async () => null };
  const [unaskedStatus] = await unqueuedRoute({ now: Date.now, codeHost: unasked, repositories: oneRepository });
  assert.equal(unaskedStatus, 503);
});

test("HEY-679: the list says of a pull request the queue's time ran out on what the board did about it, as of now", async () => {
  const stateDirectory = temporaryDirectory("unqueued-returns-");
  const codeHost = createFakeCodeHost();
  codeHost.unqueued.set("o/r", [pull(null)]);
  const { url, head, removal } = pull(null);
  const at = Date.parse(present(removal, "the removal").at);
  await changeQueueReturn(stateDirectory, url, { now: at, change: () => ({ head, at, timedOut: true, returned: { at, after: at }, putBack: [at] }) });
  const toldAfter = async (minutes: number) => {
    const [, answer] = await unqueuedRoute({ now: () => at + minutes * 60_000, codeHost, repositories: oneRepository, stateDir: stateDirectory });
    return ((answer as UnqueuedReadAnswer).repositories[0].pulls[0] as ToldPull).unstarted;
  };
  assert.equal(await toldAfter(1), "the merge queue's time for its checks ran out; put back at 06:12Z");
  assert.equal(await toldAfter(60), "the merge queue's time for its checks ran out; the arm bot was asked at 06:12Z and it is still out: queue it by hand");
});
