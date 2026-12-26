// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the readers are injected, and the clones are throwaway git repositories in a temporary directory (a11ign/agent-org#754)
/**
 * The tags read from real clones, and the fixture helpers that start programs; the decisions are in `dora-budget-spent-is-not-a-timeout.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { buildHistory } from "../dora/clone-history-fixture.ts";
import { childMakingADirectory, cloneNoTags, cloneWithoutTags } from "../dora/clone-retry-fixture.ts";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { readRepository, tagReleasesFrom } from "./dora.ts";
import type { UntypedFixture } from "./index.types.ts";


const MIN_TAGS = 100;
const TAGS = 120;
const MS_PER_MINUTE = 60_000;
const NOW = Date.parse("2026-10-06T00:00:00Z");
const FIRST_RELEASE_AT = Date.parse("2026-10-05T00:00:00Z");
const REPOSITORY = { repo: "a11ign/frequent", release: { kind: "tag" as const }, releasablePaths: ["src/"] };

const scratch = temporaryDirectoryForFile("dora-budget-e2e-");

/** A linear history of `TAGS` commits with a tag `v<i>` at each: the even ones lightweight, the odd ones annotated (a tag OBJECT, whose commit is the peeled one). */
const repositories = copiedRepository("dora-tags-", (root) => {
  const full = join(root, "full");
  const chain = buildHistory(full, Array.from({ length: TAGS }, (_, index) => ({ tag: index % 2 === 0 ? "lightweight" as const : "annotated" as const })));
  return { full, chain };
});

test("the fixture holds at least 100 tags, half of them annotated, in a real clone", () => {
  const { full } = repositories();
  assert.ok(TAGS >= MIN_TAGS);
  assert.equal(fixtureGit(full, "tag", "--list").trim().split("\n").length, TAGS);
  assert.equal(fixtureGit(full, "cat-file", "-t", "v1").trim(), "tag");
  assert.equal(fixtureGit(full, "cat-file", "-t", "v0").trim(), "commit");
});

test("END TO END: a real clone with no tags fetches them and places every release, the annotated ones peeled, with no call per tag", () => {
  const { full, chain } = repositories();
  const bare = join(scratch, "no-tags");
  cloneWithoutTags(full, bare);
  const rows = chain.map((_, index) => ({ tag_name: `v${index}`, published_at: new Date(FIRST_RELEASE_AT + index * MS_PER_MINUTE).toISOString(), draft: false }));
  const asked: string[] = [];
  let placed: (string | null)[] = [];
  const releases = (repository: UntypedFixture, window: UntypedFixture) => {
    const listed = tagReleasesFrom({ rows, repository, since: window.since, commits: { commitOf: (_repository: string, ref: string) => { asked.push(ref); return null; }, tagCommit: window.tagCommit } });
    placed = listed.map((release) => release.commit);
    return listed;
  };
  const readers = { releases, mergedPrs: () => [], regressions: () => [], range: () => null } as UntypedFixture;
  const reading = readRepository({ repository: REPOSITORY as UntypedFixture, readers, now: NOW, clones: { clones: { frequent: bare } } }) as UntypedFixture;
  assert.deepEqual(asked, []);
  assert.deepEqual(placed, chain);
  assert.equal(reading.deploymentFrequency.value, TAGS);
});

test("a fork that exits before the helper's `after` runs still has its directory removed, and with the exit fallback taken away the same child leaves it (the positive control)", () => {
  const left = childMakingADirectory(scratch, "without-fallback", "removed");
  assert.ok(existsSync(join(left, "kept")), "the control: a child whose `after` never runs and has no exit fallback leaves its directory");
  const removed = childMakingADirectory(scratch, "with-fallback", "kept");
  assert.ok(!existsSync(removed), `${removed} is still there after its process exited`);
});

test("a clone whose directory is removed while git writes it is made again once, and the second clone is the whole history", () => {
  const { full, chain } = repositories();
  const made = join(scratch, "removed-while-written");
  let calls = 0;
  cloneWithoutTags(full, made, (source, destination) => {
    calls += 1;
    if (calls > 1) {
      cloneNoTags(source, destination);
      return;
    }
    mkdirSync(join(destination, ".git", "objects", "64"), { recursive: true });
    throw Object.assign(new Error("Command failed"), { stderr: Buffer.from(`fatal: failed to copy file to '${destination}/.git/objects/64/2165ec9c474d50279dd78b9ae0e6b2a18bbe16': No such file or directory\n`) });
  });
  assert.equal(calls, 2, "the removal is made good with one more clone");
  assert.equal(fixtureGit(made, "rev-parse", "HEAD").trim(), chain[TAGS - 1]);
  assert.equal(fixtureGit(made, "tag", "--list").trim(), "", "--no-tags: the clone holds none of the tags");
});

