// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads host files the test writes under temporary directories; nothing here reaches `gh`, `herdr`, `git` or a tracker
/** HEY-384: a host with no project (ticket-only or bare) declares a `stateDir` as any host does, so every state entry goes under it. */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory, temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { parseTicketSettings } from "../ticket-mode/settings/settings-parse.ts";

const DECLARED = { clones: { a: "/src/a" }, tickets: {}, stateDir: "/srv/s" };

/** `HOME_CHECKOUT` is resolved at import, so the ticket-only host is named before the load: this file's process is such a host. */
const LOAD_HOST = join(temporaryDirectoryForFile("ticket-only-load-"), "host.json");
writeFileSync(LOAD_HOST, JSON.stringify(DECLARED));
process.env.ATOMAUT_HOST = LOAD_HOST;
const { stateEntryPath } = await import("./host-config.ts");
const { defaultRemovalLog } = await import("../worktree/worktree-removal-log.ts");

test("HEY-384: a ticket-only host's state entries go under its declared stateDir", () => {
  nameHost(LOAD_HOST);
  assert.equal(stateEntryPath("worktree-removals", { env: {} }), "/srv/s/worktree-removals");
  assert.equal(stateEntryPath("", { env: {} }), "/srv/s");
  assert.equal(defaultRemovalLog(), "/srv/s/worktree-removals");
});

test("HEY-384: state entries and ticket settings read one directory from one file", () => {
  nameHost(LOAD_HOST);
  assert.equal(stateEntryPath("", { env: {} }), parseTicketSettings(DECLARED).stateDir);
});

test("HEY-384: a bare host file's state entries go under its declared stateDir", () => {
  assert.equal(entryOn(JSON.stringify({ clones: {}, stateDir: "/srv/bare" })), "/srv/bare/lab-jobs");
});

test("HEY-384: a declared stateDir with a trailing slash is accepted, as ticket settings accept it", () => {
  assert.equal(entryOn(JSON.stringify({ tickets: {}, stateDir: "/srv/slash/" })), "/srv/slash/lab-jobs");
});

test("HEY-384: a ticket-only host that declares no stateDir keeps the default", () => {
  const home = temporaryDirectory("ticket-only-home-");
  assert.equal(entryOn(JSON.stringify({ tickets: {} }), home), `${home}/.cache/atomaut/lab-jobs`);
});

test("HEY-384: with no host file named, or none there, the default stands", () => {
  const home = temporaryDirectory("ticket-only-home-");
  for (const path of [undefined, "", join(home, "absent.json")]) assert.equal(entryUnder(path, home), `${home}/.cache/atomaut/lab-jobs`, String(path));
});

test("HEY-384: a stateDir that is not an absolute path is refused, naming the file and the field", () => {
  for (const stateDirectory of ["relative/state", "", null, 3]) {
    const path = hostFile(JSON.stringify({ tickets: {}, stateDir: stateDirectory }));
    assert.throws(() => entryUnder(path), { name: "HostConfigRefusal", field: "stateDir", source: path }, JSON.stringify(stateDirectory));
  }
});

test("HEY-384: a host file that is not JSON, or cannot be read, is refused and never answered with the default", () => {
  for (const path of [hostFile("{"), temporaryDirectory("ticket-only-unreadable-")]) assert.throws(() => entryUnder(path), { name: "HostConfigRefusal", source: path });
});

test("HEY-384: the host file is read once, so a running process does not change directories", () => {
  const path = hostFile(JSON.stringify({ tickets: {}, stateDir: "/srv/first" }));
  assert.equal(entryUnder(path), "/srv/first/lab-jobs");
  writeFileSync(path, JSON.stringify({ tickets: {}, stateDir: "/srv/second" }));
  assert.equal(entryUnder(path), "/srv/first/lab-jobs");
  rmSync(path);
  assert.equal(entryUnder(path), "/srv/first/lab-jobs");
});

/** The `lab-jobs` entry on a host whose file holds `text`, with `home` as its home directory. */
function entryOn(text: string, home?: string): string {
  return entryUnder(hostFile(text), home);
}

/** A host file of its own holding `text`. */
function hostFile(text: string): string {
  const path = join(temporaryDirectory("ticket-only-state-"), "host.json");
  writeFileSync(path, text);
  return path;
}

/** The `lab-jobs` entry with `$ATOMAUT_HOST` set to `path` (unset for `undefined`) and `home` as the home directory. It leaves the variable set. */
function entryUnder(path: string | undefined, home?: string): string {
  nameHost(path);
  return stateEntryPath("lab-jobs", { home, env: {} });
}

function nameHost(path: string | undefined): void {
  if (path === undefined) delete process.env.ATOMAUT_HOST;
  else process.env.ATOMAUT_HOST = path;
}
