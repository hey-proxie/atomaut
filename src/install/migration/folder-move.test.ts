/** HEY-280: a folder moves with a link left at its old path, is safe for a run that is live in it, and is finished by the next run when it was cut short. */
import assert from "node:assert/strict";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { COMMANDS } from "../../commands.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { migrateInstall } from "../tool-copy/tool-migrate.ts";
import { finishMove, moveFolder, moveWhole, placeLink } from "./folder-move.ts";
import type { MovableFolder } from "./index.types.ts";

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
  assert.equal(lstatSync(host.folders[0].old).isDirectory(), true);
  chmodSync(host.hostPath, 0o600);
  host.update();
  for (const { old, next } of host.folders) assert.equal(readlinkSync(old), next);
});

test("HEY-280: when the tool home's move was killed before its link, the host file is found again before a declared stateDir is judged", () => {
  const host = hostToMove("{}");
  const [home, state] = host.folders;
  writeFileSync(host.hostPath, JSON.stringify({ stateDir: state.old }));
  symlinkSync(home.next, `${home.old}.moved-link`, "dir");
  renameSync(home.old, home.next);
  host.update();
  assert.equal(readlinkSync(home.old), home.next);
  assert.equal(lstatSync(state.old).isDirectory(), true, "a declared state directory stays");
  assert.equal(JSON.parse(readFileSync(host.hostPath, "utf8")).stateDir, state.old);
});

test("HEY-569: a file a live run writes at the old path before the link is there is set aside, not replaced by the link", () => {
  const root = temporaryDirectory("folder-move-race-");
  const [old, next, aside] = [join(root, "old"), join(root, "next"), join(root, "aside")];
  writeFileSync(next, "moved");
  writeFileSync(old, "written since the rename");
  symlinkSync(next, `${old}.moved-link`, "dir");
  placeLink({ old, next, what: "file", isLeftover: () => false, isWrittenOutside: () => false, asideIn: () => aside }, `${old}.moved-link`);
  assert.equal(readFileSync(aside, "utf8"), "written since the rename");
  assert.equal(readlinkSync(old), next);
  assert.equal(existsSync(`${old}.moved-link`), false);
});

test("HEY-569: a prepared link beside a folder that stands at both paths is dropped, and no link is tried over the old one", () => {
  const folder = oldFolder();
  mkdirSync(folder.next);
  symlinkSync(folder.next, `${folder.old}.moved-link`, "dir");
  folder.move();
  assert.equal(existsSync(`${folder.old}.moved-link`), false);
  assert.doesNotMatch(folder.warned.join("\n"), /was not made/);
});

/** A file `old` to move to `next`, set aside at `aside` when it must be. */
function oldFile() {
  const root = temporaryDirectory("folder-move-file-");
  const [old, next, aside] = [join(root, "old"), join(root, "next"), join(root, "aside")];
  writeFileSync(old, "old");
  const folder: MovableFolder = { old, next, what: "file", isLeftover: () => true, isWrittenOutside: () => false, asideIn: () => aside };
  return { old, next, aside, folder };
}

test("HEY-569: a file written at the new path after it was found empty is not replaced, and the old one is set aside", () => {
  const { old, next, aside, folder } = oldFile();
  writeFileSync(next, "written by the new release");
  moveWhole(folder, assert.fail);
  assert.equal(readFileSync(next, "utf8"), "written by the new release");
  assert.equal(readFileSync(aside, "utf8"), "old");
  assert.equal(readlinkSync(old), next);
});

test("HEY-569: the old name of a file that is linked at its new path is taken away, and nothing is set aside", () => {
  const { old, next, aside, folder } = oldFile();
  linkSync(old, next);
  symlinkSync(next, `${old}.moved-link`, "dir");
  placeLink(folder, `${old}.moved-link`);
  assert.equal(readlinkSync(old), next);
  assert.equal(existsSync(aside), false);
});

test("HEY-569: a move killed after a file was linked at its new path is finished, and nothing is set aside", () => {
  const { old, next, aside, folder } = oldFile();
  linkSync(old, next);
  symlinkSync(next, `${old}.moved-link`, "dir");
  moveFolder(folder, assert.fail);
  assert.equal(readlinkSync(old), next);
  assert.equal(existsSync(aside), false);
});

test("HEY-569: a file that both paths reach through a linked folder is not removed as its own second name", () => {
  const root = temporaryDirectory("folder-move-linked-");
  const [directory, linked] = [join(root, "next"), join(root, "old")];
  mkdirSync(directory);
  symlinkSync(directory, linked, "dir");
  const [old, next] = [join(linked, "file"), join(directory, "file")];
  writeFileSync(next, "only copy");
  symlinkSync(next, `${old}.moved-link`, "dir");
  finishMove({ old, next }, assert.fail);
  assert.equal(readFileSync(next, "utf8"), "only copy");
});
