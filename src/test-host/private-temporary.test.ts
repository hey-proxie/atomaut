/**
 * The children run under this file's own private TMPDIR through `A11Y_PRIVATE_TMP_BASE`, so the test never touches `~/.cache/atomaut/tmp`.
 * The cases that start a real rstest child are in `private-temporary.e2e.test.ts`; this file starts no program.
 * The directory names stay in host-config's UNIT_SAFE_PATH alphabet (no %), because they go into file: URLs and systemd unit lines.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { BASE_ENV, createRunRoot, describeEntry, fileDirectoryName, findLeaks, finishRun, LEAK_POLICY_ENV, makeFileDirectory, makeSuiteRun, privateBase, removeRunRoot, requirePrivate, RUN_ROOT_ENV, testFileOf } from "./private-temporary.ts";
import type { LeakerDirectory, LiveSkipInput, RunnerSetupConfig } from "./private-temporary.types.ts";
import { leakReport } from "./private-temporary/leak-report.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));

const CONFIG_PATH = join(REPO, "scripts", "rstest", "rstest.config.ts");
/** The config is read only when it is on disk: CI's agentOrg job lays the tool out without scripts/, and a static import would fail this whole file at load. The file's other tests still run under tsx --test. */
const loaded = existsSync(CONFIG_PATH) ? await import(pathToFileURL(CONFIG_PATH).href) : undefined;
const config: RunnerSetupConfig | undefined = loaded?.default;

/** Made under os.tmpdir(), which is this file's private directory when the suite runs under its own config, as the LIVE test asserts. */
const scratch = mkdtempSync(join(tmpdir(), "private-tmp-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("requirePrivate refuses empty, unset, relative and shared paths, and accepts a run root and what is inside it", () => {
  const base = freshBase("guard");
  assert.throws(() => requirePrivate("", base), /empty or unset/);
  assert.throws(() => requirePrivate(undefined, base), /empty or unset/);
  assert.throws(() => requirePrivate("run-x/a", base), /relative/);
  assert.throws(() => requirePrivate("/tmp", base), /not a run root/);
  assert.throws(() => requirePrivate(base, base), /not a run root/);
  assert.throws(() => requirePrivate(join(base, "not-a-run", "a"), base), /not a run root/);
  assert.throws(() => requirePrivate(join(base, "run-1", "..", ".."), base), /not a run root/);
  assert.throws(() => requirePrivate(`${base}-sibling/run-1`, base), /not a run root/);
  assert.equal(requirePrivate(join(base, "run-1"), base), join(base, "run-1"));
  assert.equal(requirePrivate(join(base, "run-1", "a", "b"), base), join(base, "run-1", "a", "b"));
});

test("removeRunRoot with the TMPDIR-shaped inputs the incident came from: an empty value and the shared directory both refuse and delete nothing", async () => {
  const base = freshBase("refuse");
  const witness = join(base, "witness.txt");
  writeFileSync(witness, "x");
  for (const bad of ["", base, "/tmp"]) await assert.rejects(removeRunRoot(bad, base), /private-tmp: refusing/);
  assert.ok(existsSync(witness), "a refused removal leaves the base alone");
});

test("HEY-500: what goes by itself inside a tree does not stop its removal", async () => {
  const base = freshBase("gone");
  const runRoot = join(base, "run-1");
  mkdirSync(join(runRoot, "inner"), { recursive: true });
  for (const name of ["a", "b", join("inner", "c")]) writeFileSync(join(runRoot, name), "");
  let asked = 0;
  await removeRunRoot(runRoot, base, async (path) => {
    asked++;
    for (const name of readdirSync(runRoot)) rmSync(join(runRoot, name), { recursive: true });
    await unlink(path);
  });
  assert.ok(asked > 0, "the files went while the tree was being removed");
  assert.equal(existsSync(runRoot), false);
});

test("HEY-500: a file inside a tree that will not go for another reason stops its removal", async () => {
  const base = freshBase("stays");
  const runRoot = join(base, "run-1");
  mkdirSync(runRoot);
  writeFileSync(join(runRoot, "a"), "");
  const refused = Object.assign(new Error("not permitted"), { code: "EPERM" });
  await assert.rejects(removeRunRoot(runRoot, base, async () => { throw refused; }), refused);
  assert.ok(existsSync(join(runRoot, "a")));
});

test("a file's directory is made, named from its path and read back out of it", async () => {
  const base = freshBase("enter");
  const runRoot = await createRunRoot({ base, now: new Date("2026-10-06T12:00:00.000Z"), pid: 7 });
  assert.match(runRoot, /\/run-20261006T120000Z-7-[0-9a-f]{6}$/);
  const environment: NodeJS.ProcessEnv = {};
  const directory = await makeFileDirectory({ runRoot, testPath: "/p/src/a/b.test.ts", projectRoot: "/p", env: environment, base });
  assert.deepEqual(environment, {}, "the caller's environment is not changed: the setup file points TMPDIR at the directory");
  assert.ok(existsSync(directory), "the directory is made");
  assert.equal(directory, join(runRoot, fileDirectoryName("/p/src/a/b.test.ts", "/p")));
  assert.equal(testFileOf(fileDirectoryName("/p/src/a/b.test.ts", "/p")), "src/a/b.test.ts");
  for (const path of ["src/a/b.test.ts", "src/x@y/c@-d.test.mjs", "src/@/@@-/z.test.ts"]) {
    assert.match(fileDirectoryName(`/p/${path}`, "/p"), /^[A-Za-z0-9_.@-]+$/);
    assert.equal(testFileOf(fileDirectoryName(`/p/${path}`, "/p")), path);
  }
  await assert.rejects(makeFileDirectory({ runRoot: undefined, testPath: "/p/x.test.ts", projectRoot: "/p", env: environment, base }), /empty or unset/);
  await assert.rejects(makeFileDirectory({ runRoot: "", testPath: "/p/x.test.ts", projectRoot: "/p", env: environment, base }), /empty or unset/);
  await removeRunRoot(runRoot, base);
  assert.equal(existsSync(runRoot), false);
});

test("findLeaks names a file whose directory holds something, not one whose directory is empty or absent; leakReport says so and is silent otherwise", async () => {
  const base = freshBase("leaks");
  const runRoot = await createRunRoot({ base });
  const environment: NodeJS.ProcessEnv = {};
  await makeFileDirectory({ runRoot, testPath: "/p/src/clean.test.ts", projectRoot: "/p", env: environment, base });
  const leakerDirectory = await makeFileDirectory({ runRoot, testPath: "/p/src/leaker.test.ts", projectRoot: "/p", env: environment, base });
  for (const name of ["a", "b", "c", "d", "e", "f", "g"]) mkdirSync(join(leakerDirectory, name, "deep"), { recursive: true });
  const cacheOnlyDirectory = await makeFileDirectory({ runRoot, testPath: "/p/src/cache-only.test.ts", projectRoot: "/p", env: environment, base });
  for (const name of ["tsx-1000", "v8-compile-cache-1000", "node-compile-cache"]) mkdirSync(join(cacheOnlyDirectory, name));
  mkdirSync(join(leakerDirectory, "tsx-1000-mine"));
  mkdirSync(join(leakerDirectory, "node-compile-cache-mine"));
  const leaks = await findLeaks(runRoot, { base });
  assert.deepEqual(leaks.map(({ file }) => file), ["src/leaker.test.ts"], "the runtime's own caches are not a leak, and a look-alike name still is");
  assert.deepEqual(leaks[0]?.entries, ["a", "b", "c", "d", "e", "f", "g", "node-compile-cache-mine", "tsx-1000-mine"]);
  const [headline = "", line = ""] = leakReport(leaks);
  assert.match(headline, /1 test file\(s\) left something/);
  assert.match(line, /src\/leaker\.test\.ts left 9 in its TMPDIR: a, b, c, d, e, \.\.\. and 4 more/);
  assert.deepEqual(leakReport([]), []);
  await removeRunRoot(runRoot, base);
  assert.equal(existsSync(runRoot), false, "a run root with a nested tree is gone");
});

/**
 * The report line as it was before the details were appended: the new line must begin with it, so the log greps that read it keep matching.
 * @param file the test file's path, as the report names it
 * @param names the names of the entries it left in its TMPDIR
 */
const earlierLine = (file: string, names: string[]) => `  ${file} left ${names.length} in its TMPDIR: ${names.join(", ")}`;

const NOW = Date.parse("2026-10-11T12:00:00.000Z");
const touch = (path: string, msBeforeNow: number) => utimesSync(path, new Date(NOW - msBeforeNow), new Date(NOW - msBeforeNow));

async function leakerDirectory(name: string, testPath = "/p/src/leaker.test.ts"): Promise<LeakerDirectory> {
  const base = freshBase(name);
  const runRoot = await createRunRoot({ base });
  const directory = await makeFileDirectory({ runRoot, testPath, projectRoot: "/p", env: {}, base });
  return { base, runRoot, dir: directory };
}

function freshBase(name: string): string {
  const base = join(scratch, name);
  mkdirSync(base, { recursive: true });
  return base;
}

test("a leaked directory is reported as a directory with its entry count, its first three names and its age; the earlier line is a prefix of the new one", async () => {
  const { base, runRoot, dir: directory } = await leakerDirectory("detail-dir");
  const sandbox = join(directory, "a11y-git-sandbox-bhoTMu");
  mkdirSync(join(sandbox, ".git"), { recursive: true });
  writeFileSync(join(sandbox, "a.txt"), "x");
  writeFileSync(join(sandbox, "b.txt"), "x");
  touch(sandbox, 120);
  const wide = join(directory, "wide");
  mkdirSync(wide);
  for (const name of ["a", "b", "c", "d", "e"]) writeFileSync(join(wide, name), "x");
  touch(wide, 185_000);
  const leaks = await findLeaks(runRoot, { base, now: NOW });
  assert.deepEqual(leaks[0]?.details, [
    { name: "a11y-git-sandbox-bhoTMu", kind: "directory", count: 3, first: [".git", "a.txt", "b.txt"], ageMs: 120 },
    { name: "wide", kind: "directory", count: 5, first: ["a", "b", "c"], ageMs: 185_000 },
  ]);
  const [, line = ""] = leakReport(leaks);
  assert.ok(line.startsWith(earlierLine("src/leaker.test.ts", ["a11y-git-sandbox-bhoTMu", "wide"])), line);
  assert.match(line, /a11y-git-sandbox-bhoTMu: directory of 3 entries \(\.git, a\.txt, b\.txt\), modified 120ms before the teardown/);
  assert.match(line, /wide: directory of 5 entries \(a, b, c, \.\.\.\), modified 3m05s before the teardown/);
  await removeRunRoot(runRoot, base);
});

test("an empty directory, a plain file and a symlink are each reported as what they are, the file with its age and no entry count", async () => {
  const { base, runRoot, dir: directory } = await leakerDirectory("detail-file");
  mkdirSync(join(directory, "a-empty"));
  writeFileSync(join(directory, "b-file"), "x");
  touch(join(directory, "b-file"), 5000);
  symlinkSync("/nonexistent-target", join(directory, "c-link"));
  const leaks = await findLeaks(runRoot, { base, now: NOW });
  const [empty, file, link] = leaks[0]?.details ?? [];
  assert.equal(empty?.kind, "directory");
  assert.deepEqual(file, { name: "b-file", kind: "file", ageMs: 5000 });
  assert.equal(link?.kind, "other", "a symlink is read as itself, and a dangling one is not 'vanished'");
  const [, line = ""] = leakReport(leaks);
  assert.match(line, /a-empty: empty directory, modified/);
  assert.match(line, /b-file: file, modified 5\.0s before the teardown(;|$)/, "a file carries no entry count");
  assert.match(line, /c-link: not a file or directory, modified/);
  await removeRunRoot(runRoot, base);
});

test("NEGATIVE CONTROL: an entry that vanishes between the directory read and the lstat, and one that cannot be read, are each reported and each still a leak", async () => {
  const { base, runRoot, dir: directory } = await leakerDirectory("detail-unreadable");
  mkdirSync(join(directory, "a-gone"));
  writeFileSync(join(directory, "b-kept"), "x");
  const removingFirst: typeof describeEntry = async (parent, name, now) => {
    if (name === "a-gone") rmSync(join(parent, name), { recursive: true });
    return describeEntry(parent, name, now);
  };
  const leaks = await findLeaks(runRoot, { base, now: NOW, describe: removingFirst });
  assert.deepEqual(leaks[0]?.entries, ["a-gone", "b-kept"], "the vanished entry is still counted");
  assert.deepEqual(leaks[0]?.details[0], { name: "a-gone", kind: "vanished" });
  assert.match(leakReport(leaks)[1] ?? "", /left 2 in its TMPDIR: a-gone, b-kept; a-gone: vanished before it could be read; b-kept: file/);
  assert.deepEqual(await describeEntry(directory, "never-existed", NOW), { name: "never-existed", kind: "vanished" });

  if (process.getuid?.() === 0) return console.warn("private-tmp.test: the unreadable-directory half is not read, because this process is root and can read a mode-000 directory");
  const locked = join(directory, "c-locked");
  mkdirSync(locked);
  chmodSync(locked, 0o000);
  await readUnreadableEntry(runRoot, base, locked);
});

async function readUnreadableEntry(runRoot: string, base: string, locked: string): Promise<void> {
  try {
    await assertUnreadableEntryLeaks(runRoot, base);
  } finally {
    chmodSync(locked, 0o700);
    await removeRunRoot(runRoot, base);
  }
}

async function assertUnreadableEntryLeaks(runRoot: string, base: string): Promise<void> {
  const read = await findLeaks(runRoot, { base, now: NOW });
  assert.ok(read[0]?.entries.includes("c-locked"), "an unreadable entry is still a leak");
  const detail = read[0]?.details.find(({ name }) => name === "c-locked");
  assert.deepEqual(detail, { name: "c-locked", kind: "unreadable", reason: "EACCES" });
  assert.match(leakReport(read)[1] ?? "", /c-locked: unreadable \(EACCES\)/);
}

test("a tidy run and a directory holding only the runtime's caches report nothing and stay green; a leak is red by default and green under `report`", async () => {
  const tidy = await leakerDirectory("policy-tidy", "/p/src/tidy.test.ts");
  const cacheOnly = await makeFileDirectory({ runRoot: tidy.runRoot, testPath: "/p/src/cache.test.ts", projectRoot: "/p", env: {}, base: tidy.base });
  for (const name of ["tsx-1000", "v8-compile-cache-1000", "node-compile-cache"]) mkdirSync(join(cacheOnly, name));
  const written: string[] = [];
  const write = (line: string) => { written.push(line); };
  assert.deepEqual(await findLeaks(tidy.runRoot, { base: tidy.base, now: NOW }), []);
  await finishRun({ runRoot: tidy.runRoot, base: tidy.base, env: {}, write });
  assert.deepEqual(written, [], "nothing is said");
  assert.equal(existsSync(tidy.runRoot), false);

  const leaking = await leakerDirectory("policy-leak");
  mkdirSync(join(leaking.dir, "left-behind"));
  await assert.rejects(finishRun({ runRoot: leaking.runRoot, base: leaking.base, env: {}, write }), /1 test file\(s\) left something/);
  assert.match(written.join("\n"), /src\/leaker\.test\.ts left 1 in its TMPDIR: left-behind; left-behind: empty directory, modified/);
  assert.equal(existsSync(leaking.runRoot), false, "the run root is removed even when the run is red");

  const reported = await leakerDirectory("policy-report");
  mkdirSync(join(reported.dir, "left-behind"));
  await finishRun({ runRoot: reported.runRoot, base: reported.base, env: { [LEAK_POLICY_ENV]: "report" }, write });
});

/**
 * Why the LIVE test cannot be read here, or `undefined` when it can. The config must be on disk, and the run root its globalSetup publishes must be in the environment.
 * Under another runner there is nothing to read, so the test is skipped with its reason rather than failed; every rstest run of this repository still reads the wiring.
 * @param input the config and the environment to read
 * @param input.config the loaded config, or undefined when it is not on disk
 * @param input.env the environment, which must publish the run root
 */
function liveSkipReason(input: LiveSkipInput): string | undefined {
  if (input.config === undefined) return "scripts/rstest/rstest.config.ts is not laid out beside this file (ci.yml's agentOrg job copies no scripts/)";
  const published: string | undefined = input.env[RUN_ROOT_ENV];
  if (!published) return `${RUN_ROOT_ENV} is unset: this run is not agent-org's own rstest config, whose globalSetup publishes it`;
  return undefined;
}

test("liveSkipReason skips for an absent config and for an unset run root, and names each reason; it does NOT skip when both are present", () => {
  const present = { config: {}, env: { [RUN_ROOT_ENV]: "/run-x" } };
  assert.equal(liveSkipReason(present), undefined, "positive control: the LIVE test runs when the config is wired and the run root is published");
  assert.match(liveSkipReason({ ...present, config: undefined }) ?? "", /scripts\/rstest\/rstest\.config\.ts is not laid out/);
  assert.match(liveSkipReason({ ...present, env: {} }) ?? "", new RegExp(`${RUN_ROOT_ENV} is unset`));
  assert.match(liveSkipReason({ ...present, env: { [RUN_ROOT_ENV]: "" } }) ?? "", /is unset/, "an empty value is unset");
});

test(
  "LIVE: the real config wires both entries, and this very file is running in its own directory inside a run root",
  { skip: liveSkipReason({ config, env: process.env }) },
  () => {
    assert.equal(config?.globalSetup?.[0], "src/test-host/private-temporary.ts");
    assert.equal(config?.setupFiles?.[3], "src/test-host/private-temporary-setup.ts", "behind only the spawn count's, the program stand's and the fixture host's (HEY-74), so a later setup file already has the private TMPDIR");
    assert.ok(existsSync(join(REPO, "src/test-host/private-temporary.ts")) && existsSync(join(REPO, "src/test-host/private-temporary-setup.ts")), "both entries exist");
    const runRoot = process.env[RUN_ROOT_ENV];
    assert.ok(runRoot, `${RUN_ROOT_ENV} is published to the worker, so the globalSetup ran`);
    assert.equal(requirePrivate(runRoot, privateBase()), runRoot);
    const own = fileDirectoryName(fileURLToPath(import.meta.url), process.cwd());
  assert.equal(tmpdir(), join(runRoot, own), "TMPDIR is this file's own directory");
  },
);

test("HEY-487: a suite's run root is under the base its environment names, when the session has no memory folder to ask for one", async () => {
  const base = freshBase("suite-run");
  const made = await makeSuiteRun({ [BASE_ENV]: base });
  assert.deepEqual([made.base, dirname(made.runRoot), existsSync(made.runRoot)], [base, base, true]);
});

test("HEY-487: a suite's run root is where its session's preload puts it, and a session folder the preload leaves alone gets nothing", async () => {
  const [session, base] = [freshBase("suite-session"), freshBase("suite-base")];
  const left = await makeSuiteRun({ ATOMAUT_SESSION_TMPDIR: session, [BASE_ENV]: session });
  assert.deepEqual([left.base, dirname(left.runRoot), readdirSync(session).length], [session, session, 1], "the folder asked for on the drive is removed, and the run root is made under the base");
  const kept = await makeSuiteRun({ ATOMAUT_SESSION_TMPDIR: session, [BASE_ENV]: base });
  assert.deepEqual([kept.base, readdirSync(session).length], [base, 1]);
});
