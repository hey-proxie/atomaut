// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here spawns `gh`: git builds one temporary checkout and reads its HEAD
/** (#1505) Real git prints the checkout and its short HEAD in the order the first line of the reading takes them. The other cases are `host-units-project-checkout.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { projectUnitsLine } from "../../host-units.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

function git(directory: string, arguments_: string[]): string {
  return execFileSync("git", ["-C", directory, ...arguments_], { encoding: "utf8", env: sandboxGitEnvironment() }).trim();
}

test("#1505: a real checkout's line names its top directory and then its short HEAD", () => {
  const directory = temporaryDirectory("project-checkout-");
  git(directory, ["init", "-q"]);
  git(directory, ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "init"]);
  const units = join(directory, ".agent-org/units");
  mkdirSync(units, { recursive: true });
  writeFileSync(join(units, "a11ign-fixture.timer"), "");
  assert.equal(projectUnitsLine(units), `project units read from ${realpathSync(directory)} @ ${git(directory, ["rev-parse", "--short", "HEAD"])}, 1 files\n`);
  const bare = temporaryDirectory("no-checkout-");
  assert.equal(projectUnitsLine(bare), `project units read from ${bare} @ no HEAD (not a git checkout), 0 files\n`);
});
