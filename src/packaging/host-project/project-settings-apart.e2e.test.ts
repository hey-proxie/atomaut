// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git on scratch repositories whose only remote is another of them
/** HEY-2: `primary:update` on real git. The rest of the settings-apart cases are `project-settings-apart.test.ts`, which starts no program. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { resolveHomeProject } from "../../project/project-config.ts";
import { updatePrimary } from "../../update-primary-program.ts";

const made: string[] = [];
test.after(() => {
  for (const directory of made) rmSync(directory, { recursive: true, force: true });
});
const temporaryRoot = tmpdir();
const scratch = (name: string): string => {
  const directory = realpathSync(mkdtempSync(join(temporaryRoot, `hey-2-${name}-`)));
  made.push(directory);
  return directory;
};
const git = (cwd: string, arguments_: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...arguments_], { cwd, env: sandboxGitEnvironment(), encoding: "utf8" }).trim();
const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/** A clone with an `origin` that is one commit ahead, as the project's checkout is after a merge; and a settings folder that is a git repository with NO remote. */
function checkoutBehindOrigin() {
  const origin = scratch("origin");
  git(origin, ["init", "-q", "-b", "main"]);
  git(origin, ["commit", "-q", "--allow-empty", "-m", "first"]);
  const checkout = join(scratch("clone"), "widgets");
  git(dirname(checkout), ["clone", "-q", origin, checkout]);
  git(origin, ["commit", "-q", "--allow-empty", "-m", "merged since"]);
  const settings = scratch("settings");
  git(settings, ["init", "-q", "-b", "main"]);
  git(settings, ["commit", "-q", "--allow-empty", "-m", "settings"]);
  return { git, origin, checkout, settings };
}

test("HEY-2 DONE-WHEN 3: `primary:update` moves the CHECKOUT to origin/main, and a settings folder with no remote is not what it fetches", () => {
  const { git, origin, checkout, settings } = checkoutBehindOrigin();
  const host = join(scratch("host"), "host.json");
  write(host, JSON.stringify({ schema: 1, primary: "widgets", projects: [{ id: "widgets", checkout, settings }] }));
  const root = resolveHomeProject({ env: { ATOMAUT_HOST: host } }).checkout;
  const built: string[] = [];
  const sha = updatePrimary(root, { run: undefined, runAt: (at, argv) => { built.push(`${at} ${argv.join(" ")}`); }, changed: () => [] });
  assert.equal(sha, git(origin, ["rev-parse", "HEAD"]), "the checkout is at origin/main's newest commit");
  assert.equal(git(checkout, ["rev-parse", "HEAD"]), sha);
  assert.throws(() => updatePrimary(settings, { run: undefined, runAt: () => {}, changed: () => [] }), /origin/, "CONTROL: the settings folder, which has no remote, is what would have failed");
});
