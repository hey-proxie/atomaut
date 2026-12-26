/**
 * `drain-roster-fixture.ts`, with the fixture project made a repository: what the tests that need a tracked Region path import.
 */
import { execFileSync } from "node:child_process";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { PROJECT } from "./drain-roster-fixture.ts";

for (const commandArguments of [["init", "--quiet"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "-m", "fixture"]]) {
  execFileSync("git", commandArguments, { cwd: PROJECT, env: sandboxGitEnvironment(), stdio: "pipe" });
}
export * from "./drain-roster-fixture.ts";
