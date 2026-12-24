// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git, tar and curl run in temporary folders against a server on 127.0.0.1; nothing reaches the network
/**
 * The contract of the {@link ReleaseWorld}: one list of cases, run against the real programs and against the stand-in in memory, so the stand-in cannot drift from git, `tar` and `curl`.
 * The cases of one world share its repositories, made once, and run in the order written.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import type { ReleaseWorld } from "./release-world.ts";
import { realWorld } from "./release-world-real.ts";
import { memoryWorld } from "./release-world-memory.ts";

/** One world's folders: the remote, a bare mirror of it and a checkout of it. */
type Scene = Readonly<{ world: ReleaseWorld; root: string; work: string; mirror: string; tool: string; git: (args: string[]) => string }>;

const WORLDS: readonly (readonly [string, () => ReleaseWorld])[] = [["the programs", realWorld], ["the stand-in", memoryWorld]];

/**
 * Every case of the contract.
 * @param label the world's name in the titles
 * @param make makes the world
 */
function contract(label: string, make: () => ReleaseWorld): void {
  const scene = sceneOf(make());
  mirrorCases(label, scene);
  checkoutCases(label, scene);
  downloadCases(label, scene);
}

function sceneOf(world: ReleaseWorld): Scene {
  const root = mkdtempSync(join(tmpdir(), "release-world-"));
  after(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, "remote");
  mkdirSync(work);
  world.init(work);
  release(world, work, "1.0.0");
  const mirror = join(root, "repo.git");
  world.exec("git", ["clone", "--bare", "--quiet", "--", work, mirror], { env: sandboxGitEnv() });
  world.clone(work, join(root, "tool"));
  release(world, work, "2.0.0");
  const git = (args: string[]): string => String(world.exec("git", ["-C", mirror, ...args], { encoding: "utf8", env: sandboxGitEnv(), stdio: "pipe" }));
  return { world, root, work, mirror, tool: join(root, "tool"), git };
}

function release(world: ReleaseWorld, work: string, version: string): void {
  writeFileSync(join(work, "package.json"), `{"version":"${version}"}\n`);
  writeFileSync(join(work, `only-${version}.txt`), `${version}\n`);
  world.commit(work, version);
  world.tag(work, `v${version}`);
}

/** What the mirror is asked, of the world `label` names, in `scene`. */
function mirrorCases(label: string, scene: Scene): void {
  test(`${label}: a mirror holds the tags it was cloned with, and a fetch with --tags brings the new one`, () => {
    const { git } = scene;
    assert.equal(git(["tag", "--list"]), "v1.0.0\n");
    git(["fetch", "--force", "--tags", "--quiet", "origin"]);
    assert.equal(git(["tag", "--list"]), "v1.0.0\nv2.0.0\n");
  });
  test(`${label}: show gives a file of a tag, and throws for a path the tag does not have`, () => {
    const { git } = scene;
    assert.equal(git(["show", "refs/tags/v2.0.0:package.json"]), "{\"version\":\"2.0.0\"}\n");
    assert.throws(() => git(["show", "refs/tags/v1.0.0:only-2.0.0.txt"]), /only-2\.0\.0\.txt/);
  });
  test(`${label}: log gives a commit's date, and main has an id of eight characters once fetched`, () => {
    const { git } = scene;
    assert.match(git(["log", "-1", "--format=%cI", "refs/tags/v1.0.0"]), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\S*\n$/);
    git(["fetch", "--force", "--tags", "--quiet", "origin", "+refs/heads/main:refs/heads/main"]);
    assert.match(git(["rev-parse", "--short=8", "refs/heads/main"]), /^[0-9a-f]{8}\n$/);
    assert.equal(git(["show", "refs/heads/main:package.json"]), "{\"version\":\"2.0.0\"}\n");
  });
  test(`${label}: the mirror names its origin, and a flag nobody knows is refused`, () => {
    const { git, work } = scene;
    assert.equal(git(["remote", "get-url", "origin"]), `${work}\n`);
    assert.throws(() => git(["tag", "--no-such-flag"]));
  });
  test(`${label}: archive and tar -xf give the files of the tag, and of no other`, () => {
    const { world, root, git } = scene;
    const [archive, into] = [join(root, "v1.tar"), join(root, "unpacked")];
    mkdirSync(into);
    git(["archive", "--format=tar", `--output=${archive}`, "refs/tags/v1.0.0"]);
    world.exec("tar", ["-xf", archive, "-C", into], { stdio: "pipe" });
    assert.equal(readFileSync(join(into, "only-1.0.0.txt"), "utf8"), "1.0.0\n");
    assert.equal(existsSync(join(into, "only-2.0.0.txt")), false);
  });
}

/** What a checkout is asked, of the world `label` names, in `scene`. */
function checkoutCases(label: string, scene: Scene): void {
  test(`${label}: a checkout is clean until a tracked file changes`, () => {
    const { world, tool } = scene;
    const git = world.gitIn(tool);
    assert.equal(git(["status", "--porcelain", "--untracked-files=no"]), "");
    writeFileSync(join(tool, "package.json"), "{}\n");
    assert.equal(git(["status", "--porcelain", "--untracked-files=no"]), " M package.json\n");
    writeFileSync(join(tool, "package.json"), "{\"version\":\"1.0.0\"}\n");
  });
  test(`${label}: checkout --detach moves HEAD and the files to the tag, which HEAD then points at`, () => {
    const { world, tool } = scene;
    const git = world.gitIn(tool);
    git(["fetch", "--force", "--tags", "--quiet", "origin"]);
    git(["checkout", "--detach", "refs/tags/v2.0.0", "--quiet"]);
    assert.equal(git(["rev-parse", "HEAD"]), git(["rev-parse", "refs/tags/v2.0.0^{commit}"]));
    assert.equal(git(["tag", "--points-at", "HEAD"]), "v2.0.0\n");
    assert.equal(existsSync(join(tool, "only-2.0.0.txt")), true);
    git(["checkout", "--detach", "refs/tags/v1.0.0", "--quiet"]);
    assert.equal(existsSync(join(tool, "only-2.0.0.txt")), false);
  });
  test(`${label}: ls-tree lists a tag's files, and one path only when it is there`, () => {
    const { world, tool } = scene;
    const git = world.gitIn(tool);
    assert.equal(git(["ls-tree", "-r", "--name-only", "refs/tags/v1.0.0"]), "only-1.0.0.txt\npackage.json\n");
    assert.equal(git(["ls-tree", "--name-only", "HEAD", "--", "package.json"]), "package.json\n");
    assert.equal(git(["ls-tree", "--name-only", "HEAD", "--", "none.json"]), "");
  });
  test(`${label}: a worktree is added at a tag beside the checkout, listed, and removed; one that is not there is refused`, () => {
    const { world, root, tool } = scene;
    const git = world.gitIn(tool);
    const fresh = join(root, "fresh");
    git(["worktree", "add", "--detach", fresh, "refs/tags/v2.0.0"]);
    assert.equal(world.gitIn(fresh)(["rev-parse", "HEAD"]), git(["rev-parse", "refs/tags/v2.0.0^{commit}"]));
    assert.equal(git(["worktree", "list", "--porcelain"]).split("\n").filter((line) => line.startsWith("worktree ")).length, 2);
    git(["worktree", "remove", "--force", fresh]);
    git(["worktree", "prune"]);
    assert.equal(existsSync(fresh), false);
    assert.throws(() => git(["worktree", "remove", "--force", fresh]));
  });
}

/** What `curl` and `tar` are asked, of the world `label` names, in `scene`. */
function downloadCases(label: string, scene: Scene): void {
  test(`${label}: curl prints 200 and writes an asset, prints 404 for none, and throws for no server`, async () => {
    const { world, root } = scene;
    const server = await world.serve(join(root, "releases"));
    const dist = join(root, "dist");
    mkdirSync(dist);
    writeFileSync(join(dist, "index.html"), "<title>v1</title>\n");
    world.publish(server.root, "v1.0.0", dist);
    const get = (url: string, to: string) => String(world.exec("curl", ["-sSL", "--retry", "3", "-o", to, "-w", "%{http_code}", url], { encoding: "utf8", stdio: "pipe" }));
    const tarball = join(root, "got.tar.gz");
    assert.equal(get(`${server.url}/v1.0.0/atomaut-ui-v1.0.0.tar.gz`, tarball), "200");
    assert.equal(get(`${server.url}/v9.0.0/none`, "/dev/null"), "404");
    assert.throws(() => get("http://127.0.0.1:1/none", "/dev/null"), (err: { stderr?: unknown }) => /[Cc]onnect/.test(String(err.stderr)));
    assert.deepEqual(server.requests(), ["/v1.0.0/atomaut-ui-v1.0.0.tar.gz", "/v9.0.0/none"]);
  });
  test(`${label}: tar -xzf unpacks a published asset, and refuses a file that is no tarball`, () => {
    const { world, root } = scene;
    const into = join(root, "ui");
    mkdirSync(into);
    world.exec("tar", ["-xzf", join(root, "got.tar.gz"), "-C", into], { stdio: "pipe" });
    assert.equal(readFileSync(join(into, "index.html"), "utf8"), "<title>v1</title>\n");
    writeFileSync(join(root, "bad.tar.gz"), "not a tarball");
    assert.throws(() => world.exec("tar", ["-xzf", join(root, "bad.tar.gz"), "-C", into], { stdio: "pipe" }), /tar/);
  });
}

for (const [name, make] of WORLDS) contract(name, make);
