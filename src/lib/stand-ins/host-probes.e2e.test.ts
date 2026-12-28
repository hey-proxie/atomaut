/** What `hostProbes` answers, put to the real git over one config file and to the real door installer: the unit tests that rest on the answers start no program. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { sandboxGitEnvironment } from "../git-environment.ts";
import { temporaryDirectory } from "../temporary-fixture.ts";
import type { GitEnded, GitSaid } from "./host-probes.e2e.types.ts";
import { hostProbes } from "./host-probes.test.support.ts";

const HELPER = "credential.https://github.com.helper";

function realValues(path: string, key: string): GitSaid {
  try {
    return { status: 0, stdout: execFileSync("git", ["config", "--file", path, "--get-all", key], { encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "ignore"] }) };
  } catch (error) {
    return { status: (error as GitEnded).status, stdout: "" };
  }
}

function standInValues(path: string, key: string): GitSaid {
  const said = hostProbes({ file: "git", args: ["config", "--file", path, "--get-all", key], env: {}, cwd: "", input: "" });
  return { status: said?.status ?? 0, stdout: said?.stdout ?? "" };
}

test("the stand-in reads a config file as the real git does: every value of a key, an empty one kept, and exit 1 for none", () => {
  const directory = temporaryDirectory("host-probes-");
  const path = join(directory, "gitconfig");
  writeFileSync(path, `[user]\n\tname = A Person\n[credential "https://github.com"]\n\thelper = \n\thelper = !/bin/gh auth git-credential\n`);
  for (const [file, key] of [[path, HELPER], [path, "user.email"], [join(directory, "absent"), "user.name"]] as const) {
    assert.deepEqual(standInValues(file, key), realValues(file, key), `${key} of ${file}`);
  }
});

test("the stand-in leaves where no door was what the real installer leaves: the same bytes, the same mode", () => {
  const directory = temporaryDirectory("host-probes-door-");
  const installer = fileURLToPath(new URL("../../plugins/fakes/verdict-door/install-reviewer-bin.sh", import.meta.url));
  const real = join(directory, "real/door");
  const standIn = join(directory, "stand-in/door");
  execFileSync("bash", [installer, real], { env: sandboxGitEnvironment(), stdio: "ignore" });
  hostProbes({ file: "bash", args: [installer, standIn], env: {}, cwd: "", input: "" });
  assert.deepEqual(doorAt(standIn), doorAt(real));
});

const doorAt = (path: string) => ({ text: readFileSync(path, "utf8"), mode: statSync(path).mode });
