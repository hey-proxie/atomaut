/** The release reads and writes. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { recording, refusal, REPO, rows } from "./argument-recording.test.support.ts";

test("draftReleaseOf: a tag with a release answers whether it is a draft; `release view` failing means there is no release, and so does an answer that is not JSON", () => {
  const { run, calls } = recording(JSON.stringify({ isDraft: true }));
  assert.deepEqual(rows().draftReleaseOf({ repo: REPO, tag: "board-2026-09-14", run }), { isDraft: true });
  assert.deepEqual(calls[0], ["release", "view", "board-2026-09-14", "--repo", REPO, "--json", "isDraft"]);
  assert.deepEqual(rows().draftReleaseOf({ repo: REPO, tag: "t", run: () => JSON.stringify({ isDraft: false }) }), { isDraft: false }, "CONTROL: a release that is not a draft is a release");
  assert.equal(rows().draftReleaseOf({ repo: REPO, tag: "t", run: () => { throw refusal("release not found"); } }), null);
  assert.equal(rows().draftReleaseOf({ repo: REPO, tag: "t", run: () => "<html>" }), null);
});

test("createDraftRelease creates a DRAFT with the file attached, titled and noted; uploadReleaseAsset replaces an asset of the same name", () => {
  const { run, calls } = recording();
  rows().createDraftRelease({ repo: REPO, tag: "board-2026-09-14", file: "/tmp/edition.pdf", title: "Board report — 2026-09-14", notes: "the notes", run });
  assert.deepEqual(calls[0], ["release", "create", "board-2026-09-14", "/tmp/edition.pdf", "--repo", REPO, "--draft", "--title", "Board report — 2026-09-14", "--notes", "the notes"]);
  rows().uploadReleaseAsset({ repo: REPO, tag: "board-2026-09-14", file: "/tmp/edition.pdf", run });
  assert.deepEqual(calls[1], ["release", "upload", "board-2026-09-14", "/tmp/edition.pdf", "--repo", REPO, "--clobber"]);
  assert.throws(() => rows().createDraftRelease({ repo: REPO, tag: "t", file: "f", title: "t", notes: "n", run: () => { throw refusal("HTTP 422"); } }), /Command failed/);
});
