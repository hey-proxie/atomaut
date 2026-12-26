// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- drives the hook in process over folders this file makes and a stand-in git; nothing reaches `git`, `gh`, `herdr` or the network
/** HEY-137: a worker's push waits for `check:changed`. Every gate case goes through the hook's PreToolUse entry, with a payload whose `cwd` is a repository made here. Git is the stand-in `check-git.e2e.test.ts` holds to the real one. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stampPathOf, writeStamp } from "../../lib/test-runs/check-stamp.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { pushesOf } from "../shell-reading/git-commands.ts";
import { main } from "../hook.ts";
import { cliCheckGit, substituteCheckGit } from "./check-gate.ts";
import { memoryCheckGit } from "./check-git-memory.test.support.ts";

const PUSH = "git push -u origin b";
const WITH_CHECK = { scripts: { "check:changed": "node scripts/check-changed.ts" } };

const { git, commit } = memoryCheckGit();
substituteCheckGit(git);
after(() => substituteCheckGit(cliCheckGit));

/** A repository whose check has passed on the tree of `HEAD`. */
function checkedRepository(): string {
  const root = repository();
  writeStamp(root, git.headTreeOf(root));
  return root;
}

/** A repository with one commit holding `manifest` as its `package.json`, and none when it is null. */
function repository(manifest: object | string | null = WITH_CHECK): string {
  const root = temporaryDirectory("check-gate-repo-");
  if (manifest !== null) writeFileSync(join(root, "package.json"), typeof manifest === "string" ? manifest : JSON.stringify(manifest));
  writeFileSync(join(root, ".gitignore"), "node_modules/\n");
  commit(root);
  return root;
}

/** The hook's PreToolUse verdict on `command` run in `cwd`, for a ticket with no other gate. */
const run = (command: string, cwd: string | undefined) =>
  main(JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }), ["pre-tool-use", temporaryDirectory("check-gate-ticket-")]);
const said = (result: ReturnType<typeof run>): string => result.say.filter((line) => /check:changed/.test(line)).join("\n");

/** `command` run in `cwd` is refused, and the refusal says `why`. */
function assertHeld(command: string, cwd: string | undefined, why: RegExp): void {
  const refused = run(command, cwd);
  assert.equal(refused.code, 2, command);
  assert.match(said(refused), why);
}

/** `command` run in `cwd` is let through, and the gate says nothing of it. */
function assertLetThrough(command: string, cwd: string): void {
  const allowed = run(command, cwd);
  assert.equal(allowed.code, 0, command);
  assert.equal(said(allowed), "", command);
}

/** `command` run in `cwd` is let through, and the gate says it did not check it. */
function assertAllowedOutLoud(command: string, cwd: string | undefined): void {
  const allowed = run(command, cwd);
  assert.equal(allowed.code, 0, `${command} in ${cwd}`);
  assert.match(said(allowed), /ticket:hook: .*so this push is ALLOWED without the check:changed gate\./);
}

/**
 * The directory each push of a command runs in, from the directory the command starts in.
 * @param command the Bash command
 * @param cwd the directory the command starts in
 */
const directories = (command: string, cwd: string | undefined) => pushesOf(command, cwd).map((push) => push.directory);

test("a push in a repository with check:changed and no stamp is refused, however the command spells it", () => {
  const root = repository();
  for (const command of [PUSH, "bash -c 'git push origin b'", "git -c user.name=a push", "npm test && git push"]) {
    assertHeld(command, root, /ticket-mode: run `pnpm run check:changed` before you push: it has not passed on the commit you are pushing \(no stamp\)/);
  }
  for (const command of ["git status", "git stash push", "git log --grep=push"]) assertLetThrough(command, root);
});

test("a push is refused when the stamp names another tree, and allowed when it names HEAD's", () => {
  const root = checkedRepository();
  assertLetThrough(PUSH, root);
  writeFileSync(join(root, "new.ts"), "export {};\n");
  commit(root);
  assertHeld(PUSH, root, /\(it last passed on another tree\)/);
});

test("a stamp that cannot be parsed refuses the push", () => {
  const root = repository();
  mkdirSync(dirname(stampPathOf(root)), { recursive: true });
  writeFileSync(stampPathOf(root), "{");
  assertHeld(PUSH, root, /\(no stamp\)/);
});

test("a command that commits and pushes is refused although the stamp names HEAD", () => {
  const root = checkedRepository();
  for (const command of ["git commit -m x && git push", "git merge main; git push", "bash -c 'git commit -m x && git push'"]) assertHeld(command, root, /this command makes a commit/);
  assertLetThrough("git push; git pull --rebase", root);
});

test("the repository is the one the call runs in: its -C and cd, and only then its cwd", () => {
  const checked = checkedRepository();
  const unchecked = repository();
  for (const command of [`git -C ${unchecked} push`, `cd ${unchecked} && git push`, `cd "${unchecked}" && git push origin b`]) assertHeld(command, checked, /no stamp/);
  for (const command of [`git -C ${checked} push`, `cd ${checked} && git push`]) assertLetThrough(command, unchecked);
  assertHeld(`git -C ${unchecked} push`, undefined, /no stamp/);
});

test("a repository with no check:changed script, or no manifest, is never held", () => {
  for (const manifest of [{ scripts: { test: "true" } }, {}, null]) assertLetThrough(PUSH, repository(manifest));
});

test("a push the gate cannot judge is allowed, and says so", () => {
  const cases = [[PUSH, temporaryDirectory("check-gate-plain-")], [PUSH, undefined], ["cd $WORKTREE && git push", checkedRepository()], [PUSH, repository("{ not json")]] as const;
  for (const [command, cwd] of cases) assertAllowedOutLoud(command, cwd);
});

test("a command that only mentions a push, or pushes no commit, is not held", () => {
  const root = repository();
  const commands = [
    'grep -rn "git push" docs', "echo 'git push'", "git status # then git push", 'gh pr comment 1 --body "then run git push"', "cat > notes.md <<'EOF'\nrun git push when done\nEOF",
    "git push origin --delete old", "git push origin :old", "git push --dry-run", "git commit -m \"$(cat <<'EOF'\nfix: hold git push\nEOF\n)\"",
  ];
  for (const command of commands) assertLetThrough(command, root);
});

test("a push a shell runs is held: a script handed to it, a heredoc it reads, and a cd behind a keyword or pushd", () => {
  const checked = checkedRepository();
  const unchecked = repository();
  const commands = [
    "bash <<EOF\ngit -C UNCHECKED push\nEOF", "eval 'git -C UNCHECKED push'", "git push && bash -c 'git -C UNCHECKED push'",
    'out="$(git -C UNCHECKED push 2>&1)"', "bash -o pipefail -c 'git -C UNCHECKED push'",
    "{ cd UNCHECKED && git push; }", "if cd UNCHECKED; then git push; fi", "pushd UNCHECKED && git push", "cd -- UNCHECKED && git push",
  ];
  for (const command of commands) assertHeld(command.replace("UNCHECKED", () => unchecked), checked, /no stamp/);
  assertLetThrough(`(cd ${unchecked} && ls) && git push`, checked);
});

test("the directory of each push: cd and -C applied in order, and a quoted cd in a message moves nothing", () => {
  assert.deepEqual(directories("cd a && git -C b -C c push", "/w"), ["/w/a/b/c"]);
  assert.deepEqual(directories('echo "then; cd /elsewhere" && git push', "/w"), ["/w"]);
  assert.deepEqual(directories("bash -c 'cd sub && git push'", "/w"), ["/w/sub"]);
  assert.deepEqual(directories("git -C sub push", undefined), [undefined]);
  assert.deepEqual(directories("git status", "/w"), []);
});
