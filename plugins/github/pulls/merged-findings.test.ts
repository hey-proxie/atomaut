// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `mergedPullReads` is handed a stub `run`; nothing here spawns `gh` or needs a token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GhFailure } from "../gh.ts";
import { addedSections, mergedPullReads, SECTION_CHARS } from "./merged-findings.ts";
import { snapshotsHolding, snapshotsOf } from "./pull-snapshot-fixture.ts";
import type { PullFile, RefusalError } from "./merged-findings.types.ts";

const URL = "https://github.com/a11ign/announcement-emulator/pull/3";

/** A diff that adds a section to a write-up, a subsection to a second one, a changeset, an acceptance file and a changelog entry, and only touches a line of the README. */
const DIFF = [
  "diff --git a/docs/announcement-emulator-spike.md b/docs/announcement-emulator-spike.md",
  "--- a/docs/announcement-emulator-spike.md",
  "+++ b/docs/announcement-emulator-spike.md",
  "@@ -10,3 +10,9 @@",
  " existing context line",
  "-removed line",
  "+### Scripted replay",
  "+",
  "+Cookie dialogs drop pages.",
  "+Handle them before the replay starts.",
  "+## Limits",
  "+Only the first dialog is dismissed.",
  "diff --git a/.changeset/replay.md b/.changeset/replay.md",
  "--- /dev/null",
  "+++ b/.changeset/replay.md",
  "+# A changeset heading",
  "+not a finding",
  "diff --git a/.acceptance/branch.md b/.acceptance/branch.md",
  "+# Acceptance heading",
  "diff --git a/CHANGELOG.md b/CHANGELOG.md",
  "+## 1.2.0",
  "diff --git a/src/replay.ts b/src/replay.ts",
  "+# not markdown",
  "diff --git a/README.md b/README.md",
  "+one more sentence, under a heading the diff only shows as context",
].join("\n");

test("addedSections returns the headings a pull request added to its write-ups, each with the lines added under it, and nothing from a changeset, an acceptance file, the changelog or code", async () => {
  assert.deepEqual(addedSections(DIFF), [
    { file: "docs/announcement-emulator-spike.md", heading: "### Scripted replay", text: "Cookie dialogs drop pages.\nHandle them before the replay starts." },
    { file: "docs/announcement-emulator-spike.md", heading: "## Limits", text: "Only the first dialog is dismissed." },
  ]);
});

test("addedSections takes a heading inside a code fence for text, and cuts a section that is too long, saying so", async () => {
  const diff = ["diff --git a/docs/a.md b/docs/a.md", "+## Found", "+```sh", "+# a comment, not a heading", "+```", `+${"x".repeat(SECTION_CHARS + 10)}`].join("\n");
  const [only, ...rest] = addedSections(diff);
  assert.equal(rest.length, 0);
  assert.equal(only.heading, "## Found");
  assert.ok(only.text.startsWith("```sh\n# a comment, not a heading\n```\n"));
  assert.ok(only.text.endsWith(`(cut at ${SECTION_CHARS} characters)`));
});

test("addedSections takes a heading added inside a fence the diff only shows as context for text, and a removed fence line moves nothing", async () => {
  const diff = ["diff --git a/docs/a.md b/docs/a.md", "@@ -3,4 +3,5 @@", " ```md", "+### fake", "+text in the fence", " ```", "+## Real", "+found it",
    "@@ -20,3 +21,4 @@", "-```sh", " plain", "+## Also real", "+more"].join("\n");
  assert.deepEqual(addedSections(diff), [{ file: "docs/a.md", heading: "## Real", text: "found it" }, { file: "docs/a.md", heading: "## Also real", text: "more" }]);
});

/** Snapshots that hold `view` as the pull request, and a `run` that answers the diff read with `diff` and records each call. */
function answering(view: Record<string, unknown>, diff: string) {
  const calls: string[][] = [];
  return { calls, snapshots: snapshotsHolding({ number: 3, ...view }, {}, "a11ign/announcement-emulator"), run: async (commandArguments: string[]) => { calls.push(commandArguments); return diff; } };
}

test("readMergedFindings returns the pull request's title, number, body and the sections its diff added", async () => {
  const { snapshots, run, calls } = answering({ number: 3, title: "feat: scripted replay", body: "## What it found\n\nCookie dialogs drop pages.", state: "MERGED" }, DIFF);
  const found = await mergedPullReads(snapshots, run).readMergedFindings(URL);
  assert.equal(found?.title, "feat: scripted replay");
  assert.equal(found?.number, 3);
  assert.equal(found?.body, "## What it found\n\nCookie dialogs drop pages.");
  assert.deepEqual(found?.sections.map(({ heading }) => heading), ["### Scripted replay", "## Limits"]);
  assert.deepEqual(calls, [["api", "-H", "Accept: application/vnd.github.v3.diff", "repos/a11ign/announcement-emulator/pulls/3"]], "the diff is the REST read of the pull request, which is conditional; the pull request itself is the snapshot's");
});

test("readMergedFindings is null, never 'it found nothing', for a pull request that has not merged and a repository that cannot be read", async () => {
  const open = answering({ number: 3, title: "t", body: "", state: "OPEN" }, DIFF);
  assert.equal(await mergedPullReads(open.snapshots, open.run).readMergedFindings(URL), null, "an open pull request's findings are not final");
  assert.equal(open.calls.length, 0, "and its diff is not read");
  assert.equal(await mergedPullReads(snapshotsOf({}), async () => DIFF).readMergedFindings(URL), null, "a repository the snapshots cannot read");
});

test("readMergedFindings rejects with gh's error when the diff of a merged pull request is refused, so a caller can say why it has no findings", async () => {
  const merged = answering({ number: 3, title: "t", body: "", state: "MERGED" }, DIFF);
  await assert.rejects(mergedPullReads(merged.snapshots, async () => { throw new Error("diff too large"); }).readMergedFindings(URL), /diff too large/);
});

test("a merged pull request with no body is read with an empty one", async () => {
  const { snapshots, run } = answering({ number: 3, title: "t", body: null, state: "MERGED" }, "");
  const found = await mergedPullReads(snapshots, run).readMergedFindings(URL);
  assert.equal(found?.body, "");
});

const TOO_LARGE = () => refusedWith(406, [{ code: "too_large" }]);

/** What the runner rejects with when GitHub answers `status` with `errors`, as `gh api -i` prints it. */
function refusedWith(status: number, errors: RefusalError[]): GhFailure {
  const body = JSON.stringify({ message: "Sorry, the diff exceeded the maximum number of files (300).", errors, status: String(status) });
  return new GhFailure(["api"], { status: 1, stdout: `HTTP/2.0 ${status} Refused\r\nContent-Type: application/json\r\n\r\n${body}`, stderr: `gh: HTTP ${status}` });
}

const writeUp = (filename: string, heading: string): PullFile => ({ filename, status: "added", patch: `@@ -0,0 +1,2 @@\n+## ${heading}\n+found ${heading}` });

const code = (at: number): PullFile => ({ filename: `src/${at}.ts`, status: "added", patch: "@@ -0,0 +1 @@\n+## not markdown" });

/** Two pages of files: a write-up on each, the first page full. */
const PAGES: PullFile[][] = [[writeUp("docs/first.md", "First"), ...Array.from({ length: 99 }, (_, at) => code(at))], [code(100), writeUp("docs/second.md", "Second")]];

/** The diff GitHub would give for `files`, were it not too large. */
const diffOf = (files: PullFile[]): string => files.map(({ filename, patch }) => `diff --git a/${filename} b/${filename}\n--- /dev/null\n+++ b/${filename}\n${patch}`).join("\n");

/** A merged pull request whose diff read is answered by `diff` and whose pages of files by `page`, over one reader. */
function merged({ diff = async (): Promise<string> => { throw TOO_LARGE(); }, page = async (at: number): Promise<PullFile[]> => PAGES[at - 1] ?? [] } = {}) {
  const asked: string[] = [];
  const snapshots = snapshotsHolding({ number: 3, title: "t", body: "Closes A-1", state: "MERGED" }, {}, "a11ign/announcement-emulator");
  const reads = mergedPullReads(snapshots, async (commandArguments) => {
    const path = commandArguments.at(-1) ?? "";
    const listed = /\/files\?per_page=100&page=(\d+)$/.exec(path)?.[1];
    asked.push(listed === undefined ? "diff" : `page ${listed}`);
    return listed === undefined ? diff() : JSON.stringify(await page(Number(listed)));
  });
  return { asked, reads };
}

test("HEY-409: a diff refused as too_large gives the sections the diff would have, read from every page of the pull request's files", async () => {
  const { reads, asked } = merged();
  const found = await reads.readMergedFindings(URL);
  const expected = addedSections(diffOf(PAGES.flat()));
  assert.deepEqual(found?.sections, expected);
  assert.deepEqual(found?.sections.map(({ heading }) => heading), ["## First", "## Second"]);
  assert.equal(found?.unread, undefined);
  assert.deepEqual(asked, ["diff", "page 1", "page 2"]);
});

test("HEY-409: a write-up whose patch GitHub left out is named as unread, though it counts no changes, and a removed file, a changeset and code are not", async () => {
  const listed: PullFile[] = [{ filename: "results/rule.md", status: "added" }, { filename: "docs/gone.md", status: "removed" }, { filename: ".changeset/a.md", status: "added" }, { filename: "src/big.ts", status: "added" },
    writeUp("docs/a.md", "Kept")];
  const found = await merged({ page: async () => listed }).reads.readMergedFindings(URL);
  assert.deepEqual(found?.unread, ["results/rule.md"]);
  assert.deepEqual(found?.sections.map(({ heading }) => heading), ["## Kept"]);
});

test("HEY-409: after 30 full pages no 31st is asked for, and the files past GitHub's cap are said to be unread", async () => {
  const full = Array.from({ length: 100 }, (_, at) => code(at));
  const { reads, asked } = merged({ page: async () => full });
  const found = await reads.readMergedFindings(URL);
  assert.deepEqual(found?.unread, ["any markdown file after the first 3000 files of the pull request"]);
  assert.equal(asked.at(-1), "page 30");
});

test("HEY-409: a diff GitHub refused as too_large is asked for once: the next read goes to the files", async () => {
  const { reads, asked } = merged();
  await reads.readMergedFindings(URL);
  await reads.readMergedFindings(URL);
  assert.deepEqual(asked, ["diff", "page 1", "page 2", "page 1", "page 2"]);
});

for (const [name, refusal] of [["a 502", () => refusedWith(502, [])], ["a 406 without too_large", () => refusedWith(406, [{ code: "custom" }])]] as const) {
  test(`HEY-409: ${name} on the diff rejects as before, asks for no files and is asked for again`, async () => {
    const thrown = refusal();
    const { reads, asked } = merged({ diff: async () => { throw thrown; } });
    await assert.rejects(reads.readMergedFindings(URL), (error) => error === thrown);
    await assert.rejects(reads.readMergedFindings(URL), (error) => error === thrown);
    assert.deepEqual(asked, ["diff", "diff"]);
  });
}

test("HEY-409: a refused page of files rejects the whole read with gh's error, and the next read asks for the files and not the diff", async () => {
  let isRefusing = true;
  const thrown = refusedWith(502, []);
  const { reads, asked } = merged({ page: async (at) => { if (isRefusing && at === 2) throw thrown; return PAGES[at - 1]; } });
  await assert.rejects(reads.readMergedFindings(URL), (error) => error === thrown);
  isRefusing = false;
  const second = await reads.readMergedFindings(URL);
  assert.equal(second?.sections.length, 2);
  assert.deepEqual(asked, ["diff", "page 1", "page 2", "page 1", "page 2"]);
});

test("HEY-409: the description of a merged pull request is read with no gh call, and is null for one that has not merged", async () => {
  const { reads, asked } = merged();
  const description = await reads.readMergedDescription(URL);
  assert.deepEqual(description, { title: "t", number: 3, body: "Closes A-1" });
  assert.deepEqual(asked, []);
  const open = answering({ title: "t", body: "", state: "OPEN" }, DIFF);
  assert.equal(await mergedPullReads(open.snapshots, open.run).readMergedDescription(URL), null);
});
