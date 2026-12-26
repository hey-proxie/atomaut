// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/** Nothing here may need the network or a token: the file runs the repository's own `changeset version` over scratch git repositories. */
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnv } from "@hey-proxie/toolchain/lib/git-sandbox";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { importHistory } from "../fixtures/git-history.ts";
import type { PackageVersionManifest } from "./changelog-from-changesets.e2e.types.ts";
import { CHANGESET_BIN, CONFIG, LAST_TAG_SECTION, LAST_TAG_VERSION, NEXT_VERSION, PACKAGE_NAME, REPO, changelogProblems, changesetSummaries } from "./changelog-reading-fixture.ts";
import type { HistoryCommit } from "../fixtures/git-history.types.ts";
import assert from "node:assert/strict";

const SCRATCH = temporaryDirectoryForFile("changelog-from-changesets-");
const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const trees = { made: 0 };

/**
 * The tree a release commit starts from: the last tag's version and CHANGELOG.md, this repository's changeset config, and the unreleased changesets, each committed on its own as a merge would carry it.
 * It links this repository's node_modules, because `changeset version` resolves the config's `changelog` module from the tree it runs in.
 * @param config the changeset config the tree is written with
 */
function releaseTree(config: Record<string, unknown>): string {
  const directory = join(SCRATCH, `tree-${trees.made++}`);
  mkdirSync(directory, { recursive: true });
  importHistory(directory, releaseHistory(config));
  execFileSync("git", ["reset", "-q", "--hard"], { cwd: directory, env: sandboxGitEnv(GIT_ENV) });
  symlinkSync(`${REPO}node_modules`, join(directory, "node_modules"), "dir");
  return directory;
}

function releaseHistory(config: Record<string, unknown>): HistoryCommit[] {
  const tagged = { ref: "refs/heads/main", message: `Release v${LAST_TAG_VERSION}`, files: {
    ".gitignore": "node_modules\n",
    "package.json": `${JSON.stringify({ name: PACKAGE_NAME, version: LAST_TAG_VERSION })}\n`,
    "CHANGELOG.md": `# ${PACKAGE_NAME}\n\n${LAST_TAG_SECTION}`,
    ".changeset/config.json": `${JSON.stringify(config)}\n`,
  } };
  const changes = changesetSummaries().map((summary, index) => ({ ref: "refs/heads/main", message: `change ${index + 1}`,
    files: { [`.changeset/change-${index + 1}.md`]: changesetFile(summary, index === 0 ? "minor" : "patch") } }));
  return [tagged, ...changes];
}

function changesetFile(summary: string, bump: "minor" | "patch"): string {
  return `---\n"${PACKAGE_NAME}": ${bump}\n---\n\n${summary}\n`;
}

/**
 * Runs the repository's own `changeset version` in a tree. Only this repository can get its input wrong: `.changeset/config.json`'s `changelog` generator and the `@changesets/cli` its lockfile installs.
 * @param directory the tree the command runs in
 */
function changesetVersion(directory: string): void {
  const ran = spawnSync(process.execPath, [CHANGESET_BIN, "version"], { cwd: directory, encoding: "utf8", timeout: 120_000, env: sandboxGitEnv({ ...GIT_ENV, CI: "true" }) });
  assert.equal(ran.status, 0, `changeset version: ${ran.stdout}${ran.stderr}`);
}

test("a release with 14 changesets since the last tag gains a CHANGELOG.md section for its version listing those 14 changes", () => {
  const directory = releaseTree(CONFIG);
  changesetVersion(directory);

  const releaseChangelog = readFileSync(join(directory, "CHANGELOG.md"), "utf8");
  const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as PackageVersionManifest;
  assert.deepEqual(changelogProblems(releaseChangelog, changesetSummaries()), []);
  assert.equal(manifest.version, NEXT_VERSION);
  assert.deepEqual(readdirSync(join(directory, ".changeset")).filter((name) => name.startsWith("change-")), [], "the consumed changesets are not removed");
});

test("CONTROL: the same release with the config's changelog turned off gains no section, and the reading says so", () => {
  const directory = releaseTree({ ...CONFIG, changelog: false });
  changesetVersion(directory);

  const releaseChangelog = readFileSync(join(directory, "CHANGELOG.md"), "utf8");
  assert.deepEqual(changelogProblems(releaseChangelog, changesetSummaries()), [`no "## ${NEXT_VERSION}" section`]);
});
