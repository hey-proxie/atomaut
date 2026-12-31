import assert from "node:assert/strict";
import { test } from "node:test";

import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import { createCodeHost } from "../code-host/code-host.ts";
import { GhFailureError } from "../gh.ts";
import type { AsyncGh } from "../index.types.ts";
import { createReleaseCommitsReader } from "./release-commits.ts";

const REPOSITORY = "owner/repo";
const LIST = `repos/${REPOSITORY}/releases?per_page=10`;

/** Release `tag`, published at minute `minute`, with the fields of `more` over it. */
const release = (tag: string, minute: number, more: Record<string, unknown> = {}) => ({ tag_name: tag, draft: false, prerelease: false, published_at: `2026-12-27T01:${String(minute).padStart(2, "0")}:00Z`, ...more });

/**
 * A `gh` over `releases`, whose compares answer by `<commit>...<tag>` from `statuses` (an Error is thrown, an unnamed one is `diverged`), every path asked added to `asked`.
 */
function ghOver(releases: unknown, statuses: Record<string, string | Error> = {}, asked: string[] = []): AsyncGh {
  return async (arguments_) => {
    const path = arguments_[1];
    asked.push(path);
    if (path === LIST) {
      if (Error.isError(releases)) throw releases;
      return JSON.stringify(releases);
    }
    const status = statuses[path.slice(`repos/${REPOSITORY}/compare/`.length)] ?? "diverged";
    if (Error.isError(status)) throw status;
    return `${status}\n`;
  };
}

const readerOf = (gh: AsyncGh) => createReleaseCommitsReader({ listing: gh, compare: gh });

/** What a reader over `gh` answers of `commits`. */
const readOver = (gh: AsyncGh, ...commits: readonly string[]) => readerOf(gh)(REPOSITORY, commits);

test("HEY-469: a commit the newest release holds is held, and no older release is compared", async () => {
  const asked: string[] = [];
  const read = readerOf(ghOver([release("v1", 1), release("v2", 2)], { "a...v2": "ahead", "b...v2": "identical" }, asked));
  assert.deepEqual(await read(REPOSITORY, ["a", "b"]), { publishes: true, held: ["a", "b"], unread: [] });
  assert.deepEqual(asked, [LIST, `repos/${REPOSITORY}/compare/a...v2`, `repos/${REPOSITORY}/compare/b...v2`]);
});

test("HEY-469: a commit only an older of the three newest releases holds is held, and a fourth is not compared", async () => {
  const releases = [release("v1", 1), release("v2", 2), release("v3", 3), release("v4", 4)];
  const olderHolds = ghOver(releases, { "a...v2": "ahead", "b...v1": "ahead" });
  assert.deepEqual(await readOver(olderHolds, "a", "b"), { publishes: true, held: ["a"], unread: [] });
});

test("HEY-469: a commit no release holds is neither held nor unread", async () => {
  const noneHolds = ghOver([release("v1", 1)], { "a...v1": "behind" });
  assert.deepEqual(await readOver(noneHolds, "a"), { publishes: true, held: [], unread: [] });
});

test("HEY-469: no release, or only drafts and prereleases, publishes nothing and compares nothing", async () => {
  const asked: string[] = [];
  const nothing = { publishes: false, held: [], unread: [] };
  const unpublished = [release("v1", 1, { draft: true, published_at: null }), release("v2", 2, { prerelease: true })];
  const emptyList = ghOver([], {}, asked);
  assert.deepEqual(await readOver(emptyList, "a"), nothing);
  const unpublishedList = ghOver(unpublished, {}, asked);
  assert.deepEqual(await readOver(unpublishedList, "a"), nothing);
  assert.deepEqual(asked, [LIST, LIST]);
});

test("HEY-469: a list that is refused or of another shape is null, never a repository with no releases", async () => {
  const refusedList = ghOver(new Error("HTTP 404"));
  assert.equal(await readOver(refusedList, "a"), null);
  const otherShape = ghOver({ message: "no" });
  assert.equal(await readOver(otherShape, "a"), null);
  const untaggedList = ghOver([{ tag_name: 1 }]);
  assert.equal(await readOver(untaggedList, "a"), null);
});

test("HEY-469: a refused compare, or a status of another kind, leaves that commit unread and the others answered", async () => {
  const read = readerOf(ghOver([release("v1", 1)], { "a...v1": new Error("HTTP 404"), "b...v1": "ahead", "c...v1": "" }));
  assert.deepEqual(await read(REPOSITORY, ["a", "b", "c"]), { publishes: true, held: ["b"], unread: ["a", "c"] });
});

test("HEY-469: a release that holds the commit answers for it even when a newer compare was refused", async () => {
  const read = readerOf(ghOver([release("v1", 1), release("v2", 2)], { "a...v2": new Error("HTTP 502"), "a...v1": "ahead" }));
  assert.deepEqual(await read(REPOSITORY, ["a"]), { publishes: true, held: ["a"], unread: [] });
});

test("HEY-469: a commit and a release are compared once; a refused compare is asked again, and a new release alone is compared", async () => {
  const asked: string[] = [];
  const releases = [release("v1", 1)];
  const statuses: Record<string, string | Error> = { "b...v1": new Error("HTTP 502") };
  const read = readerOf(ghOver(releases, statuses, asked));
  await read(REPOSITORY, ["a", "b"]);
  asked.length = 0;
  releases.push(release("@scope/pkg@2", 2));
  await read(REPOSITORY, ["a", "b"]);
  assert.deepEqual(asked.filter((path) => path !== LIST), [`repos/${REPOSITORY}/compare/a...%40scope%2Fpkg%402`, `repos/${REPOSITORY}/compare/b...%40scope%2Fpkg%402`, `repos/${REPOSITORY}/compare/b...v1`]);
});

test("HEY-469: the GitHub code host serves the read through its own gh, listing conditionally and comparing with the status alone", async () => {
  const sent: string[] = [];
  const host = createCodeHost(fakePluginDependencies({ execAsync: async (_file, arguments_) => {
    sent.push(arguments_.join(" "));
    const isList = arguments_.at(-1) === LIST;
    return { status: 0, stdout: isList ? `HTTP/2.0 200 OK\r\n\r\n${JSON.stringify([release("v1", 1)])}` : "ahead\n", stderr: "" };
  } }));
  assert.deepEqual(await host.readReleasesHolding(REPOSITORY, ["a"]), { publishes: true, held: ["a"], unread: [] });
  assert.deepEqual(sent, [`api -i ${LIST}`, `api repos/${REPOSITORY}/compare/a...v1 --jq .status`]);
});

/** A `gh` whose first page is ten prereleases, and whose latest release is `latest` (an Error is thrown). */
const buried = (latest: unknown): AsyncGh => async (arguments_) => {
  const path = arguments_[1];
  if (path === LIST) return JSON.stringify(Array.from({ length: 10 }, (_, n) => release(`rc${n}`, n, { prerelease: true })));
  if (path !== `repos/${REPOSITORY}/releases/latest`) return "ahead\n";
  if (Error.isError(latest)) throw latest;
  return JSON.stringify(latest);
};

const refused = (status: number): GhFailureError => new GhFailureError(["api"], { status: 1, stdout: "", stderr: `gh: refused (HTTP ${status})\n` });

test("HEY-469: a published release behind a full page of prereleases is found as the latest one", async () => {
  const buriedRelease = buried(release("v1", 0));
  assert.deepEqual(await readOver(buriedRelease, "a"), { publishes: true, held: ["a"], unread: [] });
});

test("HEY-469: a full page of prereleases with no latest release publishes nothing, and a latest release that cannot be read is null", async () => {
  const absentLatest = buried(refused(404));
  assert.deepEqual(await readOver(absentLatest, "a"), { publishes: false, held: [], unread: [] });
  const refusedLatest = buried(refused(502));
  assert.equal(await readOver(refusedLatest, "a"), null);
  const misshapenLatest = buried({ message: "no" });
  assert.equal(await readOver(misshapenLatest, "a"), null);
});

test("HEY-469: a full page with a published release among it does not ask for the latest", async () => {
  const asked: string[] = [];
  const page = Array.from({ length: 10 }, (_, n) => release(`v${n}`, n));
  await readOver(ghOver(page, { "a...v9": "ahead" }, asked), "a");
  assert.deepEqual(asked, [LIST, `repos/${REPOSITORY}/compare/a...v9`]);
});

test("HEY-469: a release with no tag, draft or prerelease field is another shape, and null", async () => {
  const shapes = [null, { draft: false, prerelease: false }, { tag_name: "v1", prerelease: false }, { tag_name: "v1", draft: false }];
  const answers = await Promise.all(shapes.map((shape) => readOver(ghOver([shape]), "a")));
  assert.deepEqual(answers, [null, null, null, null]);
});
