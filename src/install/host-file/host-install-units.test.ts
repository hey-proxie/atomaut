/** HEY-383: a host set up with `host:install` alone records its host file only in the services that command installed. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { hostFilePath, hostPointerPath, instanceHostFilePath } from "../paths.ts";

/** What `host:install` renders: `hostFile` in an unquoted variable. */
const told = (hostFile: string) => `[Service]\nType=oneshot\nEnvironment=ATOMAUT_HOST=${hostFile}\n`;

/** A home whose systemd user folder holds `files`, by path under that folder. */
function home(files: Record<string, string>): string {
  const root = temporaryDirectory("host-install-units-");
  for (const [name, text] of Object.entries(files)) write(join(root, ".config", "systemd", "user", name), text);
  return root;
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

const found = (root: string) => hostFilePath({}, root);
const fallback = (root: string) => join(root, ".atomaut", "host.json");

test("HEY-383: a host:install unit names the host file, unquoted as it is rendered", () => {
  const projectUnit = told("/srv/project.json");
  assert.equal(found(home({ "acme-worktree-prune.service": projectUnit })), "/srv/project.json");
});

test("HEY-383: the variable, onboard's record and the instance unit still win over a host:install unit", () => {
  const root = home({ "acme-worktree-prune.service": told("/srv/project.json") });
  assert.equal(hostFilePath({ ATOMAUT_HOST: "/srv/env.json" }, root), "/srv/env.json");
  write(join(root, ".config", "systemd", "user", "atomaut-instance.service"), `[Service]\nEnvironment="ATOMAUT_HOST=/srv/instance.json"\n`);
  assert.equal(found(root), "/srv/instance.json");
  write(hostPointerPath({}, root), "/srv/recorded.json\n");
  assert.equal(found(root), "/srv/recorded.json");
});

test("HEY-383: a drop-in overrides the unit, the drop-ins apply in name order, and only *.conf is one", () => {
  const root = home({
    "acme-worktree-prune.service": told("/srv/unit.json"),
    "acme-worktree-prune.service.d/10-first.conf": told("/srv/first.json"),
    "acme-worktree-prune.service.d/20-last.conf": told("/srv/last.json"),
    "acme-worktree-prune.service.d/30-note.txt": told("/srv/note.json"),
  });
  assert.equal(found(root), "/srv/last.json");
});

test("HEY-383: a service that names no host file leaves the answer to the others", () => {
  const root = home({ "acme-event-receiver.service": told("/srv/receiver.json"), "acme-worktree-prune.service": "[Service]\n" });
  assert.equal(found(root), "/srv/receiver.json");
});

test("a work-tick service left by an older release is not shipped, so the file it names is not read", () => {
  const left = home({ "acme-work-tick.service": told("/srv/tick.json"), "acme-event-receiver.service": told("/srv/receiver.json") });
  assert.equal(found(left), "/srv/receiver.json");
});

test("HEY-383: services that name different files are passed over", () => {
  const differing = home({ "acme-event-receiver.service": told("/srv/a.json"), "acme-tmp-prune.service": told("/srv/b.json") });
  assert.equal(found(differing), fallback(differing));
  const agreeing = home({ "a-event-receiver.service": told("/srv/a.json"), "a-tmp-prune.service": told("/srv/a.json") });
  assert.equal(found(agreeing), "/srv/a.json");
});

test("HEY-383: a relative value, a kept copy, a unit that is not shipped and a name with no prefix answer nothing", () => {
  const root = home({
    "acme-worktree-prune.service": told("relative/host.json"),
    "acme-worktree-prune.service.bak-20261225": told("/srv/copy.json"),
    "other.service": told("/srv/other.json"),
    "worktree-prune.service": told("/srv/unprefixed.json"),
  });
  assert.equal(found(root), fallback(root));
});

test("HEY-383: a home with no systemd folder has no units", () => {
  const root = temporaryDirectory("host-install-units-none-");
  assert.equal(found(root), fallback(root));
});

test("HEY-383: the instance's host file is not read from a host:install unit", () => {
  const root = home({ "acme-worktree-prune.service": told("/srv/project.json") });
  assert.equal(instanceHostFilePath({}, root), fallback(root));
});
