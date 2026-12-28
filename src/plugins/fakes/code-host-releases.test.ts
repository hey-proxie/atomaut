import assert from "node:assert/strict";
import { test } from "node:test";

import { OPTIONAL_OPERATION_CHECKS } from "../conformance/code-host/optional-operation-checks.ts";
import { createFakeCodeHost } from "./code-host.ts";

const RELEASES_CHECK = "readReleasesHolding answers null for a repository it cannot read, and says only of the commits asked what it holds";

test("HEY-469: the fake says which of the commits asked its seeded releases hold, none for a repository it holds with none, and null for one it cannot ask about", async () => {
  const host = createFakeCodeHost();
  host.seedPull("owner/repo", 1, {});
  host.repositoriesWorld.byOwner.clear();
  host.releases.releases.set("owner/released", { publishes: true, held: ["a"] });
  assert.deepEqual(await host.readReleasesHolding!("owner/released", ["a", "b"]), { publishes: true, held: ["a"], unread: [] });
  assert.deepEqual(await host.readReleasesHolding!("owner/repo", ["a"]), { publishes: false, held: [], unread: [] });
  assert.equal(await host.readReleasesHolding!("owner/nowhere", ["a"]), null);
});

test("HEY-469: a code host that reads releases wrongly fails that check", async () => {
  const nothing = { publishes: false, held: [], unread: [] };
  const answers = [nothing, { publishes: "no", held: [], unread: [] }, { publishes: true, unread: [] }, { publishes: true, held: [] }, { publishes: true, held: ["0".repeat(40)], unread: [] }, { publishes: true, held: [], unread: ["other"] }, { publishes: true, held: { length: 0 }, unread: [] }, { publishes: true, held: [], unread: { every: () => true } }];
  const check = OPTIONAL_OPERATION_CHECKS[RELEASES_CHECK]!;
  await Promise.all(answers.map((answer, index) => {
    const host = createFakeCodeHost();
    host.readReleasesHolding = async (repository) => (index > 0 && repository.startsWith("no-such") ? null : answer as never);
    return assert.rejects(async () => check.run({ host, probe: { repository: "owner/repo" } } as never));
  }));
});

test("HEY-469: the check asks of a commit no repository holds, in the missing repository and in the probe's", async () => {
  const asked: (readonly string[])[] = [];
  const host = createFakeCodeHost();
  host.readReleasesHolding = async (repository, commits) => {
    asked.push(commits);
    return repository.startsWith("no-such") ? null : { publishes: false, held: [], unread: [] };
  };
  await OPTIONAL_OPERATION_CHECKS[RELEASES_CHECK]!.run({ host, probe: { repository: "owner/repo" } } as never);
  assert.deepEqual(asked, [["0".repeat(40)], ["0".repeat(40)]]);
});
