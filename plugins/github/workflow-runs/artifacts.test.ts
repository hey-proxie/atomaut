// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: filingRows -- the code host is made over fake deps and only its artifact reads are called
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCodeHost } from "../code-host/code-host.ts";
import { artifactDownloadArguments, artifactListArguments, ARTIFACTS_READ, createArtifactFilesReader, defaultBranchArguments, MAX_FILE_BYTES, readArtifactFile, realArtifactFiles } from "./artifacts.ts";
import type { ArtifactAsk, ArtifactFiles, MemoryArtifactFiles, RecordedGh } from "./artifacts.types.ts";
import type { AsyncGh } from "../index.types.ts";
import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";

const REPOSITORY = "a11ign/a11ign";
const ASK: ArtifactAsk = { repository: REPOSITORY, artifactName: "board-reading", fileName: "reading.json" };

/** The artifact of run `runId`, created at `createdAt`, as `gh api repos/<repo>/actions/artifacts` prints it, the fields the reader ignores included; `over` changes its fields (an `expired` one, say). */
const artifact = (runId: number, createdAt: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: runId * 10, name: "board-reading", size_in_bytes: 412, expired: false, created_at: createdAt, expires_at: "2027-01-10T08:00:00Z", workflow_run: { id: runId, head_branch: "main", repository_id: 70, head_repository_id: 70 }, ...over,
});
const EXPIRED = { expired: true };
/** The artifact of run `runId` made on the pull request's branch of the repository itself, and (`fromFork`) one made on a fork's branch of the default branch's name. */
const onPullRequestBranch = (runId: number): Record<string, unknown> => artifact(runId, "2026-12-14T08:00:00Z", { workflow_run: { id: runId, head_branch: "admin/a-pull-request", repository_id: 70, head_repository_id: 70 } });
const fromFork = (runId: number): Record<string, unknown> => artifact(runId, "2026-12-14T08:00:00Z", { workflow_run: { id: runId, head_branch: "main", repository_id: 70, head_repository_id: 99 } });
const listing = (...artifacts: Record<string, unknown>[]): string => JSON.stringify({ total_count: artifacts.length, artifacts });

/** With `branch` as the answer to the default-branch read, the artifact is not read and nothing is downloaded. */
async function assertUnreadWhenBranchIs(branch: string): Promise<void> {
  const { gh, calls } = recordingGh(listing(artifact(100, "2026-11-30T08:00:00Z")), "ok", branch);
  assert.equal(await readArtifactFile(ASK, gh, memoryFiles()), null, JSON.stringify(branch));
  assert.equal(calls.some((call) => call[0] === "run"), false);
}

/** A stand-in for the files: the directory a download goes to, what the download put there (`held`, by path), and whether the directory was removed. */
function memoryFiles(held: Record<string, string> = {}): MemoryArtifactFiles {
  const made: string[] = [];
  const removed: string[] = [];
  const read: string[] = [];
  return {
    made, removed, read,
    makeDirectory: async () => { made.push("/scratch/artifact-1"); return "/scratch/artifact-1"; },
    readFile: async (path) => { read.push(path); return held[path] ?? null; },
    removeDirectory: async (path) => { removed.push(path); },
  };
}

/** Reading with `files`, when the listing is `answer`, answers null with only the listing asked for. */
async function assertOnlyListed(answer: string, files: ArtifactFiles): Promise<void> {
  const { gh, calls } = recordingGh(answer);
  assert.equal(await readArtifactFile(ASK, gh, files), null);
  assert.equal(calls.length, 1, "only the listing was asked for");
}

/** A `gh` that answers `list` for the listing and `branch` for the default branch, records every call and, on a download, succeeds or refuses as `download` says. */
function recordingGh(list: string | Error, download: "ok" | Error = "ok", branch = "main\n"): RecordedGh {
  const calls: string[][] = [];
  const gh: AsyncGh = async (arguments_) => {
    calls.push(arguments_);
    if (arguments_.includes("--jq")) return branch;
    const answer = arguments_[0] === "api" ? list : (download === "ok" ? "" : download);
    if (Error.isError(answer)) throw answer;
    return answer;
  };
  return { gh, calls };
}

/** The reader of recent artifacts over a `gh` that answers `list`, with the default branch `branch`, and files in memory. */
const readerOf = (list: string | Error, branch = "main\n") => createArtifactFilesReader(recordingGh(list, "ok", branch).gh, memoryFiles());

/** The newest artifact of `ASK` through `files`, when the listing is `list`: its read, or null. */
const readWhenListed = (list: string | Error, files: ArtifactFiles) => readArtifactFile(ASK, recordingGh(list).gh, files);

test("A11-548: the newest unexpired artifact of the name is downloaded by its run and the file in it is read, with the time the artifact was created", async () => {
  const files = memoryFiles({ "/scratch/artifact-1/reading.json": "{\"schema\":1}" });
  const { gh, calls } = recordingGh(listing(artifact(200, "2026-12-07T08:00:00Z"), artifact(100, "2026-11-30T08:00:00Z")));
  assert.deepEqual(await readArtifactFile(ASK, gh, files), { text: "{\"schema\":1}", createdAt: "2026-12-07T08:00:00Z" });
  const download = artifactDownloadArguments({ ask: ASK, artifact: { runId: 200, createdAt: "2026-12-07T08:00:00Z" }, directory: "/scratch/artifact-1" });
  assert.deepEqual(calls, [artifactListArguments(REPOSITORY, "board-reading"), defaultBranchArguments(REPOSITORY), download]);
  assert.deepEqual(calls[0], ["api", "repos/a11ign/a11ign/actions/artifacts?name=board-reading&per_page=5"]);
  assert.deepEqual(calls[2], ["run", "download", "200", "--repo", REPOSITORY, "-n", "board-reading", "-D", "/scratch/artifact-1"]);
  assert.deepEqual(files.read, ["/scratch/artifact-1/reading.json"]);
});

test("A11-548: an expired artifact is skipped, and the newest by time is taken even when GitHub lists it later", async () => {
  const files = memoryFiles({ "/scratch/artifact-1/reading.json": "{}" });
  const { gh, calls } = recordingGh(listing(artifact(300, "2026-12-14T08:00:00Z", EXPIRED), artifact(100, "2026-11-30T08:00:00Z"), artifact(200, "2026-12-07T08:00:00Z")));
  const read = await readArtifactFile(ASK, gh, files);
  assert.equal(read?.createdAt, "2026-12-07T08:00:00Z");
  assert.equal(calls[2][2], "200", "the expired artifact's run is not downloaded");
});

test("A11-548: only a run of the default branch of the repository itself is trusted: a pull request's, another branch's and a fork's artifact of the name are not read", async () => {
  const files = memoryFiles({ "/scratch/artifact-1/reading.json": "{}" });
  const { gh, calls } = recordingGh(listing(onPullRequestBranch(900), fromFork(901), artifact(100, "2026-11-30T08:00:00Z")));
  const read = await readArtifactFile(ASK, gh, files);
  assert.equal(read?.createdAt, "2026-11-30T08:00:00Z", "the older default-branch artifact is the reading, not the newer ones");
  assert.equal(calls.find((call) => call[0] === "run")?.[2], "100");
  const onlyUntrusted = recordingGh(listing(onPullRequestBranch(900), fromFork(901)));
  assert.equal(await readArtifactFile(ASK, onlyUntrusted.gh, memoryFiles()), null);
  assert.equal(onlyUntrusted.calls.some((call) => call[0] === "run"), false, "nothing was downloaded");
});

test("A11-548: a default branch that cannot be read is null, and nothing is downloaded", async () => {
  for (const branch of ["", "\n", "trunk\n"]) await assertUnreadWhenBranchIs(branch);
});

test("A11-548: with no unexpired artifact, nothing is downloaded and the answer is null", async () => {
  const files = memoryFiles();
  for (const none of [listing(), listing(artifact(300, "2026-12-14T08:00:00Z", EXPIRED))]) await assertOnlyListed(none, files);
  assert.deepEqual(files.made, [], "no directory was made");
});

test("A11-548: a refused listing, a listing that does not parse and one with no artifact list are null, never an error", async () => {
  const files = memoryFiles();
  assert.equal(await readWhenListed(new Error("HTTP 404: Not Found"), files), null);
  assert.equal(await readWhenListed("not json", files), null);
  assert.equal(await readWhenListed(JSON.stringify({ message: "Not Found" }), files), null);
  const noRun = listing({ ...artifact(1, "2026-12-07T08:00:00Z"), workflow_run: null });
  assert.equal(await readWhenListed(noRun, files), null, "an artifact with no run is not one to download");
  const runNoBranch = listing(artifact(1, "2026-12-07T08:00:00Z", { workflow_run: { id: 1 } }));
  assert.equal(await readWhenListed(runNoBranch, files), null, "nor is one whose run names no branch");
  const notATime = listing({ ...artifact(1, "not a time") });
  assert.equal(await readWhenListed(notATime, files), null);
});

test("A11-548: a refused download and a file the artifact does not hold are null, and the directory is removed either way", async () => {
  const refused = memoryFiles();
  const dated = listing(artifact(1, "2026-12-07T08:00:00Z"));
  const refusing = recordingGh(dated, new Error("no artifact matches"));
  assert.equal(await readArtifactFile(ASK, refusing.gh, refused), null);
  assert.deepEqual(refused.removed, ["/scratch/artifact-1"]);
  const missing = memoryFiles({ "/scratch/artifact-1/other.json": "{}" });
  assert.equal(await readWhenListed(dated, missing), null);
  assert.deepEqual(missing.removed, ["/scratch/artifact-1"]);
  const read = memoryFiles({ "/scratch/artifact-1/reading.json": "{}" });
  await readWhenListed(dated, read);
  assert.deepEqual(read.removed, ["/scratch/artifact-1"], "a file that was read leaves no directory behind");
});

test("A11-548: a name that is not a plain path segment is null without a call", async () => {
  const { gh, calls } = recordingGh(listing(artifact(1, "2026-12-07T08:00:00Z")));
  for (const ask of [{ ...ASK, fileName: "../reading.json" }, { ...ASK, fileName: "a/b.json" }, { ...ASK, artifactName: "--repo" }, { ...ASK, artifactName: "x&per_page=1" }, { ...ASK, fileName: "" }]) assert.equal(await readArtifactFile(ask, gh, memoryFiles()), null);
  assert.deepEqual(calls, []);
});

test("A11-548: the real files read a small plain file, and nothing else, and remove what they made", async () => {
  const directory = await realArtifactFiles.makeDirectory();
  await writeFile(join(directory, "reading.json"), "{\"schema\":1}");
  await writeFile(join(directory, "big.json"), "x".repeat(MAX_FILE_BYTES + 1));
  assert.equal(await realArtifactFiles.readFile(join(directory, "reading.json")), "{\"schema\":1}");
  assert.equal(await realArtifactFiles.readFile(join(directory, "big.json")), null, "a file over the cut is not read");
  assert.equal(await realArtifactFiles.readFile(join(directory, "absent.json")), null);
  assert.equal(await realArtifactFiles.readFile(directory), null, "a directory is not a file");
  await realArtifactFiles.removeDirectory(directory);
  const left = await readdir(tmpdir());
  assert.deepEqual(left.filter((name) => directory.endsWith(name)), []);
});

test("A11-548: the GitHub code host answers readArtifactFile through its gh, and a failing gh is null", async () => {
  const calls: string[][] = [];
  const host = createCodeHost(fakePluginDependencies({
    execAsync: async (_program, arguments_) => {
      calls.push([...arguments_]);
      if (arguments_.includes("--jq")) return { status: 0, stdout: "main\n", stderr: "" };
      if (arguments_[0] === "api") return { status: 0, stdout: listing(artifact(7, "2026-12-07T08:00:00Z")), stderr: "" };
      await writeFile(join(arguments_[arguments_.indexOf("-D") + 1], "reading.json"), "{\"schema\":1}");
      return { status: 0, stdout: "", stderr: "" };
    },
  }));
  assert.deepEqual(await host.readArtifactFile?.(REPOSITORY, "board-reading", "reading.json"), { text: "{\"schema\":1}", createdAt: "2026-12-07T08:00:00Z" });
  assert.equal(calls.length, 3);
  const failing = createCodeHost(fakePluginDependencies({ execAsync: async () => ({ status: 1, stdout: "", stderr: "HTTP 404" }) }));
  assert.equal(await failing.readArtifactFile?.(REPOSITORY, "board-reading", "reading.json"), null);
});

/** A `gh` and files for a reader of every recent artifact: the listing is `held.artifacts`, which starts as `artifacts`, the download of a run in `held.refused` fails, the file of a run in `held.empty` is absent, and `downloads` records the runs downloaded. */
function history(...artifacts: Record<string, unknown>[]) {
  const held = { artifacts, refused: new Set<string>(), empty: new Set<string>() };
  const downloads: string[] = [];
  const calls: string[][] = [];
  const gh: AsyncGh = async (arguments_) => {
    calls.push(arguments_);
    if (arguments_.includes("--jq")) return "main\n";
    if (arguments_[0] === "api") return listing(...held.artifacts);
    downloads.push(arguments_[2]);
    if (held.refused.has(arguments_[2])) throw new Error("HTTP 502");
    return "";
  };
  const files: ArtifactFiles = { ...memoryFiles(), readFile: async () => (held.empty.has(downloads.at(-1)!) ? null : `run ${downloads.at(-1)}`) };
  const read = createArtifactFilesReader(gh, files);
  return { held, downloads, calls, texts: async () => {
    const reads = await read(ASK);
    return reads?.map((each) => each.text);
  } };
}

/** The artifact of run `runId`, made on the day `runId` of December 2026. */
const onDay = (runId: number): Record<string, unknown> => artifact(runId, new Date(Date.UTC(2026, 11, runId)).toISOString());

test("HEY-388: every recent artifact is answered, newest first and at most 20, from one listing of 100", async () => {
  const world = history(...Array.from({ length: 25 }, (_, at) => onDay(at + 1)));
  assert.deepEqual(await world.texts(), Array.from({ length: ARTIFACTS_READ }, (_, at) => `run ${25 - at}`));
  assert.equal(ARTIFACTS_READ, 20);
  assert.deepEqual(world.calls[0], ["api", "repos/a11ign/a11ign/actions/artifacts?name=board-reading&per_page=100"]);
});

test("HEY-388: expired artifacts and those of another branch or a fork are left out, and do not use up the 20", async () => {
  const untrusted = Array.from({ length: 30 }, (_, at) => [onPullRequestBranch(900 + at), fromFork(800 + at), artifact(700 + at, "2026-12-30T08:00:00Z", EXPIRED)]).flat();
  const world = history(...untrusted, onDay(2), onDay(1));
  assert.deepEqual(await world.texts(), ["run 2", "run 1"]);
});

test("HEY-388: two artifacts of one run are downloaded once, as the newer", async () => {
  const world = history(artifact(5, "2026-12-05T08:00:00Z"), artifact(5, "2026-12-06T08:00:00Z", { id: 51 }));
  assert.deepEqual(await world.texts(), ["run 5"]);
  assert.deepEqual(world.downloads, ["5"]);
});

test("HEY-388: a second read downloads only what is new, and answers what it read before", async () => {
  const world = history(onDay(1));
  await world.texts();
  world.held.artifacts.unshift(onDay(2));
  assert.deepEqual(await world.texts(), ["run 2", "run 1"]);
  assert.deepEqual(world.downloads, ["1", "2"]);
});

test("HEY-388: a refused download does not lose the others and is tried again, and an artifact without the file is not", async () => {
  const world = history(onDay(3), onDay(2), onDay(1));
  world.held.refused.add("2");
  world.held.empty.add("1");
  assert.deepEqual(await world.texts(), ["run 3"]);
  world.held.refused.clear();
  assert.deepEqual(await world.texts(), ["run 3", "run 2"]);
  assert.deepEqual(world.downloads, ["3", "2", "1", "2"]);
});

test("HEY-388: a refused or unreadable listing and a default branch that cannot be read are null, and no artifact is an empty list", async () => {
  for (const list of [new Error("HTTP 404"), "not json", "{}"]) assert.equal(await readerOf(list)(ASK), null);
  const noBranch = readerOf(listing(onDay(1)), "");
  assert.equal(await noBranch(ASK), null);
  assert.deepEqual(await readerOf(listing())(ASK), []);
  assert.equal(await readerOf(listing())({ ...ASK, fileName: "../x" }), null);
});

test("HEY-388: the GitHub code host answers readArtifactFiles through its gh, and downloads each artifact once", async () => {
  let downloads = 0;
  const host = createCodeHost(fakePluginDependencies({
    execAsync: async (_program, arguments_) => {
      if (arguments_.includes("--jq")) return { status: 0, stdout: "main\n", stderr: "" };
      if (arguments_[0] === "api") return { status: 0, stdout: listing(artifact(7, "2026-12-07T08:00:00Z")), stderr: "" };
      downloads += 1;
      await writeFile(join(arguments_[arguments_.indexOf("-D") + 1], "reading.json"), "{\"schema\":1}");
      return { status: 0, stdout: "", stderr: "" };
    },
  }));
  const expected = [{ text: "{\"schema\":1}", createdAt: "2026-12-07T08:00:00Z" }];
  for (let at = 0; at < 2; at++) assert.deepEqual(await host.readArtifactFiles?.(REPOSITORY, "board-reading", "reading.json"), expected);
  assert.equal(downloads, 1);
});
