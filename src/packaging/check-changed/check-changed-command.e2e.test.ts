// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `git` and the typecheck script over temporary directories; nothing reaches `gh`, `herdr` or the network
/**
 * END TO END: the command's own acts over a real repository. What the run keeps and records is in `check-changed-stages.test.ts`, which starts no program.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { main } from "../../../scripts/check-changed-program.ts";
import { CHECK_LOG } from "../../../scripts/check-stages.ts";
import { gitOutput } from "../../lib/test-runs/check-stamp.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { capture } from "./check-stages-capture.test.support.ts";

/**
 * A repository on `main` with one commit whose `typecheck` script ends with `typecheckExit`, and an uncommitted change.
 * @param typecheckExit the exit status of its `typecheck` script
 * @returns the repository's root
 */
function repository(typecheckExit = 0): string {
  const root = temporaryDirectory("check-stages-repo-");
  gitOutput(root, ["init", "-q", "-b", "main"]);
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture", scripts: { typecheck: `exit ${typecheckExit}` } }));
  writeFileSync(join(root, ".gitignore"), "node_modules/\n");
  writeFileSync(join(root, "NOTES.md"), "one\n");
  gitOutput(root, ["add", "-A"]);
  gitOutput(root, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "c"]);
  writeFileSync(join(root, "NOTES.md"), "two\n");
  return root;
}

test("end to end: the command's own acts plan, run the typecheck script, pass and leave the run's line", async () => {
  const slotDirectory = temporaryDirectory("check-stages-slots-");
  const root = repository();
  const { printed, answer } = await capture(() => main([], root, { record: { dir: slotDirectory, label: "end to end" } }));
  assert.equal(answer, 0, printed);
  assert.match(printed, /check:changed: passed in \d+ s \(lint 0 s, typecheck \d+ s, changesets 0 s, leaks 0 s, tests 0 s\)/);
  assert.equal(readFileSync(join(slotDirectory, CHECK_LOG), "utf8").trimEnd().split("\t").at(-1), "passed");
});

test("end to end: a typecheck script that fails fails the command", async () => {
  const { printed, answer } = await capture(() => main([], repository(1)));
  assert.equal(answer, 1);
  assert.match(printed, /check:changed: FAILED: typecheck in /);
});
