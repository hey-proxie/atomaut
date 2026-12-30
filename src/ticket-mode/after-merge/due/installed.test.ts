import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { answeringPrograms } from "../../../lib/stand-ins/stand-in-programs.test.support.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { hasAcceptanceFile, heldBySweep, isInstalled, mergesIn, OTHER_REPOSITORY_GRACE_MS, ownRepositoryOf } from "./installed.ts";
import type { MergeAt } from "./installed.types.ts";
import { TOOL_REPOSITORY, toolRelease } from "./tool-release-fixture.ts";

/** A tool folder of the repository `repository`, whose release holds the acceptance files named `accepted`. */
function toolFolder(repository: string, accepted: readonly string[]): string {
  const root = temporaryDirectory("installed-tool-");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "agent-org", repository: { type: "git", url: `git+https://github.com/${repository}.git` } }));
  mkdirSync(join(root, ".acceptance"), { recursive: true });
  for (const name of accepted) writeFileSync(join(root, ".acceptance", name), "x");
  return root;
}

const OWN = "https://github.com/a11ign/agent-org/pull/1960";
const OTHER = "https://github.com/a11ign/control/pull/9";

test("A11-302: the tool's repository is read from its package, and a tool folder holds a ticket's change when its release shipped that pull request's acceptance file", () => {
  const root = toolFolder("a11ign/agent-org", ["admin~a11-301-the-board-lists-it.md", "test~suite-off-the-network.md"]);
  assert.equal(ownRepositoryOf(root), "a11ign/agent-org");
  assert.equal(ownRepositoryOf(temporaryDirectory("no-package-")), null);
  assert.equal(hasAcceptanceFile(root, "A11-301"), true);
  assert.equal(hasAcceptanceFile(root, "A11-30"), false, "a ticket whose key only starts the same is another ticket");
  assert.equal(hasAcceptanceFile(root, "A11-302"), false);
  assert.equal(hasAcceptanceFile(temporaryDirectory("no-acceptance-"), "A11-301"), false);
});

test("HEY-317: an acceptance file named with one word and a dash before the key holds that ticket's change, and no other ticket it mentions", () => {
  const root = toolFolder("a11ign/agent-org", ["admin-a11-481-x.md", "admin-a11-301-x.md", "admin-hey-46-fix-a11-306-after.md"]);
  assert.equal(hasAcceptanceFile(root, "A11-481"), true);
  assert.equal(hasAcceptanceFile(root, "A11-30"), false, "a ticket whose key only starts the same is another ticket");
  assert.equal(hasAcceptanceFile(root, "HEY-46"), true);
  assert.equal(hasAcceptanceFile(root, "A11-306"), false, "a ticket only mentioned later in the name");
});

test("HEY-317: a merge into the tool's own repository is installed when its acceptance file has the dash form", () => {
  const root = toolFolder("a11ign/agent-org", ["admin-a11-481-x.md"]);
  assert.equal(isInstalled({ toolRoot: root, now: () => 1, merges: () => [{ url: OWN, at: 0 }], held: new Set<string>() }, "A11-481"), true);
});

test("HEY-317: a name that starts with the key still holds the change, in any case", () => {
  const root = toolFolder("a11ign/agent-org", ["A11-7-X.md"]);
  assert.equal(hasAcceptanceFile(root, "A11-7"), true);
});

test("HEY-317: the word before the dash need not be admin", () => {
  const root = toolFolder("a11ign/agent-org", ["chairman-a11-8-x.md"]);
  assert.equal(hasAcceptanceFile(root, "A11-8"), true);
});

test("A11-302: a change merged into the tool's repository is installed only when the running release holds it; one merged into another repository, once its own release has had an hour", () => {
  const root = toolFolder("a11ign/agent-org", ["admin~a11-301-x.md"]);
  let now = 10_000_000;
  const merges: Record<string, MergeAt[]> = { "A11-301": [{ url: OWN, at: now - 1 }], "A11-302": [{ url: OWN, at: now - 1 }], "A11-303": [{ url: OTHER, at: now - 1000 }], "A11-304": [{ url: OWN, at: now - 1 }, { url: OTHER, at: now - 2 * OTHER_REPOSITORY_GRACE_MS }] };
  const justMerged = { url: OWN, at: now + OTHER_REPOSITORY_GRACE_MS };
  const reads = { toolRoot: root, now: () => now, merges: (key: string) => merges[key] ?? [], held: new Set<string>() };
  assert.equal(isInstalled(reads, "A11-301"), true, "the release holds the pull request");
  assert.equal(isInstalled(reads, "A11-302"), false, "merged, not released: the running release does not hold it");
  assert.equal(isInstalled(reads, "A11-303"), false, "another repository's change, merged a moment ago");
  now += OTHER_REPOSITORY_GRACE_MS;
  assert.equal(isInstalled(reads, "A11-303"), true, "and after the hour");
  assert.equal(isInstalled(reads, "A11-304"), false, "every pull request of the ticket must be installed");
  assert.equal(isInstalled(reads, "A11-399"), true, "a ticket whose merges the run log no longer holds reads as installed");
  merges["A11-305"] = [justMerged];
  assert.equal(isInstalled({ ...reads, toolRoot: undefined }, "A11-305"), false, "with no tool folder an own-repository change is judged as another repository's: by time");
  assert.equal(isInstalled({ ...reads, toolRoot: undefined }, "A11-302"), true, "and an old one reads as installed");
});

test("A11-302: the merges of a ticket are read out of its run log", () => {
  assert.deepEqual(mergesIn([{ kind: "started", model: "m", effort: "e", instance: null, at: 1 }, { kind: "merged", url: OWN, at: 5 }]), [{ url: OWN, at: 5 }]);
  assert.deepEqual(mergesIn(undefined), []);
});

const merge = (commit?: string) => ({ url: `https://github.com/${TOOL_REPOSITORY}/pull/2526`, at: 0, ...(commit !== undefined && { commit }) });

/** Whether `A11-1`, whose run log holds `merges`, is installed in the tool folder `toolRoot`, as one sweep reads it. */
async function isInstalledIn(toolRoot: string, merges: readonly ReturnType<typeof merge>[]): Promise<boolean> {
  const reads = { toolRoot, merges: () => merges };
  const held = await heldBySweep(reads, ["A11-1"]);
  return isInstalled({ ...reads, now: () => 1, held }, "A11-1");
}

test("HEY-355: with no acceptance file naming the ticket, a merge commit the running version holds is installed, and one it does not hold is not, whatever an older merge of the same number says", async () => {
  const { root, released, unreleased, git } = toolRelease();
  await answeringPrograms(git, async () => {
    assert.equal(await isInstalledIn(root, [merge(released)]), true);
    assert.equal(await isInstalledIn(root, [merge(unreleased)]), false, "the history holds an older repository's #2526, not this one");
    assert.equal(await isInstalledIn(root, [merge(released), merge(unreleased)]), false, "every merge must be installed");
    const unheld = [merge("0".repeat(40))];
    assert.equal(await isInstalledIn(root, unheld), false, "a commit the mirror does not hold");
  });
});

test("HEY-355: a merge with no commit keeps the file's answer, and the acceptance file still counts", async () => {
  const { root } = toolRelease();
  assert.equal(await isInstalledIn(root, [merge()]), false);
  writeFileSync(join(root, ".acceptance", "a11-1-x.md"), "x");
  assert.equal(await isInstalledIn(root, [merge()]), true);
});

test("HEY-355: a history that cannot be read keeps the file's answer", async () => {
  const root = toolFolder(TOOL_REPOSITORY, ["a11-2-x.md"]);
  const reads = { toolRoot: root, merges: () => [merge("a".repeat(40))] };
  const held = await answeringPrograms(toolRelease().git, () => heldBySweep(reads, ["A11-1", "A11-2"]));
  assert.equal(isInstalled({ ...reads, now: () => 1, held }, "A11-1"), false);
  assert.equal(isInstalled({ ...reads, now: () => 1, held }, "A11-2"), true);
});

test("HEY-355: the merge commit of a run log's merged event is read with the merge", () => {
  assert.deepEqual(mergesIn([{ kind: "merged", url: OWN, commit: "abc", at: 5 }, { kind: "merged", url: OTHER, commit: { unreadable: "the host did not say" }, at: 6 }]), [{ url: OWN, commit: "abc", at: 5 }, { url: OTHER, at: 6 }]);
});

test("HEY-355: a ticket with no merge into the tool's repository does not have the acceptance folder read for it", async () => {
  const root = toolFolder(TOOL_REPOSITORY, []);
  rmSync(join(root, ".acceptance"), { recursive: true });
  writeFileSync(join(root, ".acceptance"), "not a folder");
  assert.deepEqual(await heldBySweep({ toolRoot: root, merges: () => [{ url: OTHER, at: 0, commit: "a".repeat(40) }] }, ["A11-1"]), new Set());
});

test("HEY-469: a merge into another repository counts once a release holds it, waits while one publishes and holds it not, and otherwise counts after the hour", () => {
  const rows: [boolean | undefined, number, boolean][] = [
    [true, 0, true], [true, OTHER_REPOSITORY_GRACE_MS, true],
    [false, 0, false], [false, OTHER_REPOSITORY_GRACE_MS, false],
    [undefined, OTHER_REPOSITORY_GRACE_MS - 1, false], [undefined, OTHER_REPOSITORY_GRACE_MS, true],
  ];
  for (const [said, age, expected] of rows) {
    const reads = { toolRoot: undefined, now: () => age, merges: () => [{ url: OTHER, at: 0 }], held: new Set<string>(), released: () => said };
    assert.equal(isInstalled(reads, "A11-1"), expected, `the releases say ${said}, ${age} ms after the merge`);
  }
});

test("HEY-469: a merge into the tool's own repository is not judged by the releases", () => {
  const root = toolFolder("a11ign/agent-org", []);
  assert.equal(isInstalled({ toolRoot: root, now: () => 1, merges: () => [{ url: OWN, at: 0 }], held: new Set<string>(), released: () => true }, "A11-1"), false);
});
