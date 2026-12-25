// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads the no-token declaration only from a line comment
// no-token: none -- temporary directories and a git repository made in one; no token, key or GitHub call is made
/** HEY-280: a folder moves with a link left at its old path, is safe for a run that is live in it, and is finished by the next run when it was cut short. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { COMMANDS } from "../../commands.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { moveFolder } from "./folder-move.ts";
import type { MovableFolder } from "./index.types.ts";
import { migrateStateDirectories } from "./state-directory-migration.ts";
import { migrateInstall } from "../tool-copy/tool-migrate.ts";

/** A folder `old` with a marker file in it, to be moved to `next`, and what the move says. */
function oldFolder() {
  const root = temporaryDirectory("folder-move-");
  const [old, next] = [join(root, "old"), join(root, "next")];
  mkdirSync(old);
  writeFileSync(join(old, "marker"), "here");
  const folder: MovableFolder = { old, next, what: "folder", isLeftover: () => false, isWrittenOutside: () => false };
  const warned: string[] = [];
  return { root, old, next, warned, move: () => moveFolder(folder, (line) => { warned.push(line); }) };
}

type Folder = ReturnType<typeof oldFolder>;

function assertMovedWhole({ old, next, warned }: Folder) {
  assert.equal(readlinkSync(old), next);
  assert.equal(lstatSync(next).isDirectory(), true);
  assert.equal(readFileSync(join(next, "marker"), "utf8"), "here");
  assert.equal(existsSync(`${old}.moved-link`), false, "no prepared link is left");
  assert.deepEqual(warned, []);
}

test("HEY-280: a move killed before the folder was renamed is done by the next run", () => {
  const folder = oldFolder();
  symlinkSync(folder.next, `${folder.old}.moved-link`, "dir");
  assert.equal(folder.move().length, 1);
  assertMovedWhole(folder);
});

test("HEY-280: a move killed between the folder's rename and the link's is finished by the next run", () => {
  const folder = oldFolder();
  symlinkSync(folder.next, `${folder.old}.moved-link`, "dir");
  renameSync(folder.old, folder.next);
  folder.move();
  assertMovedWhole(folder);
});

test("HEY-280: a folder the filesystem will not rename is reached at its new path, and the next run moves it", () => {
  const folder = oldFolder();
  mkdirSync(`${folder.old}.moved-link`);
  assert.deepEqual(folder.move(), []);
  assert.match(folder.warned.join(','), /was not moved to/);
  assert.equal(readlinkSync(folder.next), folder.old);
  assert.equal(readFileSync(join(folder.next, "marker"), "utf8"), "here");
  renameSync(`${folder.old}.moved-link`, join(folder.root, "out-of-the-way"));
  folder.warned.length = 0;
  assert.equal(folder.move().length, 1);
  assertMovedWhole(folder);
});

/** A host whose folders have their old names and whose host file is `hostText`, or a link to a file that holds it, and an update of it. `isLinked` picks the link. */
function hostToMove(hostText: string, { isLinked = false } = {}) {
  const home = temporaryDirectory("folder-move-host-");
  const hostPath = join(home, ".agent-org", "host.json");
  const folders = [[".agent-org", ".atomaut"], [".local/state/agent-org", ".local/state/atomaut"], [".cache/a11ign", ".cache/atomaut"]].map(([old = "", next = ""]) => ({ old: join(home, old), next: join(home, next) }));
  for (const { old } of folders) {
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, "marker"), old);
  }
  writeFileSync(isLinked ? join(home, "elsewhere.json") : hostPath, hostText);
  if (isLinked) symlinkSync(join(home, "elsewhere.json"), hostPath);
  const warned: string[] = [];
  const environment = { ATOMAUT_HOST: hostPath };
  const write = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
  const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);
  const services = { platform: "linux" as const, env: environment, home, uid: 1000, node: "/node", toolRoot: "/tool", exists: existsSync, read, write, commands: COMMANDS, user: "alice", run: () => ({ status: 0, stdout: "", stderr: "" }) };
  const tool = join(home, ".agent-org", "tool");
  const update = () => migrateInstall({ oldRoot: join(tool, "versions", "v1.0.0"), tool, home, env: environment, services, hostPath, binDir: join(home, "bin"), warn: (line) => { warned.push(line); } });
  return { folders, hostPath, warned, update };
}

const REFUSED_HOST_FILES = [
  { what: "malformed", host: () => hostToMove("{ \"tool\": "), why: /cannot be read as JSON/ },
  { what: "linked", host: () => hostToMove("{}", { isLinked: true }), why: /is a symbolic link/ },
];

for (const { what, host: make, why } of REFUSED_HOST_FILES) {
  test(`HEY-280: a ${what} host file moves no folder, says why, and leaves each reachable at its new path`, () => {
    const host = make();
    host.update();
    assert.match(host.warned.join("\n"), /no folder was moved to its new name/);
    assert.match(host.warned.join("\n"), why);
    for (const { old, next } of host.folders) {
      assert.equal(lstatSync(old).isDirectory(), true, old);
      assert.equal(readlinkSync(next), old);
    }
  });
}

test("HEY-280: a host file that cannot be written moves no folder, and the next update moves them once it can", () => {
  const host = hostToMove("{}");
  chmodSync(host.hostPath, 0o400);
  host.update();
  assert.match(host.warned.join("\n"), /cannot be written/);
  assert.equal(lstatSync(host.folders[0]!.old).isDirectory(), true);
  chmodSync(host.hostPath, 0o600);
  host.update();
  for (const { old, next } of host.folders) assert.equal(readlinkSync(old), next);
});

test("HEY-280: when the tool home's move was killed before its link, the host file is found again before a declared stateDir is judged", () => {
  const host = hostToMove("{}");
  const [home, state] = host.folders;
  writeFileSync(host.hostPath, JSON.stringify({ stateDir: state!.old }));
  symlinkSync(home!.next, `${home!.old}.moved-link`, "dir");
  renameSync(home!.old, home!.next);
  host.update();
  assert.equal(readlinkSync(home!.old), home!.next);
  assert.equal(lstatSync(state!.old).isDirectory(), true, "a declared state directory stays");
  assert.equal(JSON.parse(readFileSync(host.hostPath, "utf8")).stateDir, state!.old);
});

/**
 * Runs git in `cwd` with a fixed identity and no system or global config, and returns its output.
 * @param cwd the folder git runs in
 * @param arguments_ the git arguments
 */
const git = (cwd: string, ...arguments_: string[]): string => execFileSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", ...arguments_], { cwd, encoding: "utf8", env: sandboxGitEnvironment({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }) });

test("HEY-280: a run live in a git worktree of the old state directory writes, reads its status and commits through its old path after the move", () => {
  const home = temporaryDirectory("folder-move-live-");
  const clone = join(home, "clone");
  const oldState = join(home, ".local", "state", "agent-org");
  const worktree = join(oldState, "tickets", "worktrees", "HEY-1", "atomaut");
  mkdirSync(clone);
  git(clone, "init", "--quiet", "--initial-branch=main");
  git(clone, "commit", "--quiet", "--allow-empty", "-m", "first");
  mkdirSync(dirname(worktree), { recursive: true });
  git(clone, "worktree", "add", "--quiet", "-b", "hey-1", worktree);
  assert.equal(migrateStateDirectories({ home, hostPath: join(home, "host.json"), warn: assert.fail }).length, 1);
  writeFileSync(join(worktree, "made-after.txt"), "work");
  assert.equal(git(worktree, "status", "--porcelain").trim(), "?? made-after.txt");
  git(worktree, "add", "made-after.txt");
  git(worktree, "commit", "--quiet", "-m", "after the move");
  assert.equal(git(clone, "log", "-1", "--format=%s", "hey-1").trim(), "after the move");
  assert.equal(readFileSync(join(home, ".local", "state", "atomaut", "tickets", "worktrees", "HEY-1", "atomaut", "made-after.txt"), "utf8"), "work");
});
