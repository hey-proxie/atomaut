/** HEY-536: the `release-age` job's script, run as the runner runs it: what it installs is the base's lockfile, not the one under judgement. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { importHistory } from "../packaging/fixtures/git-history.ts";
import type { Workflow } from "./ci-job.types.ts";

const ci = parse(readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8")) as Workflow;
const script = ci.jobs["release-age"]?.steps?.find((step) => step.run?.includes("release-age-cli.ts"))?.run ?? "";

const treeOf = (version: string): Record<string, string> => ({
  "package.json": `manifest ${version}\n`,
  "pnpm-lock.yaml": `lock ${version}\n`,
  "pnpm-workspace.yaml": `workspace ${version}\n`,
});
/** The base's tree from before the lint package was on npm. */
const TREE_WITH_TARBALL = { ...treeOf("base"), "vendor/tool.tgz": "tarball base\n" };

/**
 * What the job prints in a checkout whose last commit moves every file the install reads, with a `pnpm` that prints what it would install from and a `node` that does nothing.
 * @param base the files of the commit before the last
 */
function runScript(base: Record<string, string>): string {
  const checkout = temporaryDirectory("release-age-job-");
  importHistory(checkout, [
    { ref: "refs/heads/main", message: "base", files: base },
    { ref: "refs/heads/main", message: "change", files: treeOf("head") },
  ]);
  spawnSync("git", ["checkout", "-q", "-f", "main"], { cwd: checkout, env: sandboxGitEnvironment() });
  const bin = temporaryDirectory("release-age-bin-");
  writeFileSync(join(bin, "pnpm"), '#!/bin/bash\necho "pnpm $*"; cat package.json pnpm-lock.yaml pnpm-workspace.yaml; cat vendor/tool.tgz 2>/dev/null || true\n');
  writeFileSync(join(bin, "node"), "#!/bin/bash\n");
  for (const name of ["pnpm", "node"]) chmodSync(join(bin, name), 0o755);
  const environment = { ...sandboxGitEnvironment(), PATH: [bin, process.env["PATH"]].join(delimiter), GITHUB_WORKSPACE: checkout };
  const ran = spawnSync("bash", ["-e", "-c", script], { cwd: checkout, env: environment, encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  return ran.stdout;
}

test("HEY-536: the release-age job installs from the base's lockfile, manifest, settings and vendored tarballs", () => {
  assert.equal(runScript(TREE_WITH_TARBALL), "pnpm install --frozen-lockfile --ignore-scripts\nmanifest base\nlock base\nworkspace base\ntarball base\n");
});

test("the release-age job installs from a base that has no vendored tarballs", () => {
  assert.equal(runScript(treeOf("base")), "pnpm install --frozen-lockfile --ignore-scripts\nmanifest base\nlock base\nworkspace base\n");
});
