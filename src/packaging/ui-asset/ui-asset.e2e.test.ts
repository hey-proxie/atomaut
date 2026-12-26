// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs in a repository this file builds in a temporary directory, and `tar` reads a folder it builds; nothing reaches the network
/**
 * END TO END: `scripts/ui-asset.ts` run as the workflows run it (A11-191): `released-tag` over a real repository, and `pack` with the real `tar`, whose bytes are the thing under test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { assetName, checksumLine, pack } from "../../../scripts/ui-asset-program.ts";
import { builtUi } from "./ui-asset-build.test.support.ts";
import { gitHistory, releaseOnTopOf } from "./ui-asset-releases.test.support.ts";

const SCRIPT = fileURLToPath(new URL("../../../scripts/ui-asset.ts", import.meta.url));
const GIT_ENV = sandboxGitEnvironment({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" });

test("released-tag run as the workflow runs it prints the tag, prints nothing and succeeds for a push that released none, and fails on a sha git does not know", () => {
  const repository = gitHistory();
  const merge = repository.commit("the merge");
  releaseOnTopOf({ repo: repository, merge, tag: "v0.1.0" });
  const later = repository.commit("a later merge");
  const run = (sha: string) => spawnSync(process.execPath, [SCRIPT, "released-tag", sha], { cwd: repository.dir, env: GIT_ENV, encoding: "utf8" });
  assert.deepEqual([run(merge).status, run(merge).stdout], [0, "v0.1.0\n"]);
  assert.deepEqual([run(later).status, run(later).stdout], [0, ""]);
  const unknown = run("0".repeat(40));
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /^ui-asset: /);
});

test("pack writes atomaut-ui-<tag>.tar.gz with the build at the archive root, and its checksum in sha256sum format", () => {
  const root = temporaryDirectory("ui-asset-pack-");
  const out = join(root, "out");
  const files = pack(builtUi(root), "v0.5.0", out);
  assert.equal(files.tarball, join(out, "atomaut-ui-v0.5.0.tar.gz"));
  assert.equal(files.tarball, join(out, assetName("v0.5.0")));
  assert.equal(files.checksum, `${files.tarball}.sha256`);
  const entries = execFileSync("tar", ["-tzf", files.tarball], { encoding: "utf8" }).split("\n").filter((line) => line !== "");
  assert.deepEqual(entries, ["./", "./_astro/", "./_astro/a.456.css", "./_astro/b.123.js", "./index.html", "./settings/", "./settings/index.html"], "index.html at the root, the entries sorted");
  const digest = createHash("sha256").update(readFileSync(files.tarball)).digest("hex");
  assert.equal(readFileSync(files.checksum, "utf8"), `${digest}  atomaut-ui-v0.5.0.tar.gz\n`);
  assert.equal(readFileSync(files.checksum, "utf8"), checksumLine(readFileSync(files.tarball), "atomaut-ui-v0.5.0.tar.gz"));
  assert.equal(execFileSync("sha256sum", ["-c", "atomaut-ui-v0.5.0.tar.gz.sha256"], { cwd: out, encoding: "utf8" }).trim(), "atomaut-ui-v0.5.0.tar.gz: OK", "the checksum file is what sha256sum -c reads");
});

test("pack's tarball has owner 0 and mtime 0 and is the same bytes for the same build, whatever the files' times and the second it is made", () => {
  const root = temporaryDirectory("ui-asset-pack-");
  const distribution = builtUi(root);
  const first = pack(distribution, "v0.5.0", join(root, "first"));
  const listing = execFileSync("tar", ["-tvzf", first.tarball], { encoding: "utf8", env: { ...process.env, TZ: "UTC" } });
  assert.match(listing, /^drwxr-xr-x 0\/0 +0 1970-01-01 00:00 \.\/$/m);
  assert.match(listing, /^-rw-r--r-- 0\/0 +\d+ 1970-01-01 00:00 \.\/index\.html$/m);
  utimesSync(join(distribution, "index.html"), new Date("2030-01-01T00:00:00Z"), new Date("2030-01-01T00:00:00Z"));
  const second = pack(distribution, "v0.5.0", join(root, "second"));
  assert.deepEqual(readFileSync(second.tarball), readFileSync(first.tarball));
  assert.equal(readFileSync(second.checksum, "utf8"), readFileSync(first.checksum, "utf8"));
  const other = pack(builtUi(root, "two"), "v0.5.0", join(root, "third"));
  assert.notDeepEqual(readFileSync(other.tarball), readFileSync(first.tarball), "a different build is different bytes");
});

test("pack refuses a folder with no index.html, a tag that is not a release, and says so; `dry-run` is the one other name", () => {
  const root = temporaryDirectory("ui-asset-pack-");
  const empty = join(root, "empty");
  mkdirSync(empty);
  assert.throws(() => pack(empty, "v0.5.0", join(root, "out")), /holds no index\.html, so it is not a build of the board UI/);
  assert.throws(() => pack(builtUi(root), "0.5.0", join(root, "out")), /0\.5\.0 is not a release tag/);
  assert.throws(() => pack(builtUi(root), "v0.5.0-rc1", join(root, "out")), /not a release tag/);
  assert.equal(pack(builtUi(root), "dry-run", join(root, "out")).tarball, join(root, "out", "atomaut-ui-dry-run.tar.gz"));
  const cli = spawnSync(process.execPath, [SCRIPT, "pack", empty, "v0.5.0", join(root, "out")], { encoding: "utf8" });
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /^ui-asset: .* holds no index\.html/);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "frobnicate"], { encoding: "utf8" }).status, 1);
});
