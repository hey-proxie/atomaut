// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- unit files are written into a temporary home and read back; no program is run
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
  assert.equal(found(home({ "acme-work-tick.service": projectUnit })), "/srv/project.json");
});

test("HEY-383: the variable, onboard's record and the instance unit still win over a host:install unit", () => {
  const root = home({ "acme-work-tick.service": told("/srv/project.json") });
  assert.equal(hostFilePath({ ATOMAUT_HOST: "/srv/env.json" }, root), "/srv/env.json");
  write(join(root, ".config", "systemd", "user", "atomaut-instance.service"), `[Service]\nEnvironment="ATOMAUT_HOST=/srv/instance.json"\n`);
  assert.equal(found(root), "/srv/instance.json");
  write(hostPointerPath({}, root), "/srv/recorded.json\n");
  assert.equal(found(root), "/srv/recorded.json");
});

test("HEY-383: a drop-in overrides the unit, the drop-ins apply in name order, and only *.conf is one", () => {
  const root = home({
    "acme-work-tick.service": told("/srv/unit.json"),
    "acme-work-tick.service.d/10-first.conf": told("/srv/first.json"),
    "acme-work-tick.service.d/20-last.conf": told("/srv/last.json"),
    "acme-work-tick.service.d/30-note.txt": told("/srv/note.json"),
  });
  assert.equal(found(root), "/srv/last.json");
});

test("HEY-383: work-tick answers before the other services, which answer when it names nothing", () => {
  const other = { "acme-event-receiver.service": told("/srv/receiver.json") };
  const tickUnit = told("/srv/tick.json");
  assert.equal(found(home({ ...other, "acme-work-tick.service": tickUnit })), "/srv/tick.json");
  assert.equal(found(home(other)), "/srv/receiver.json");
  assert.equal(found(home({ ...other, "acme-work-tick.service": "[Service]\n" })), "/srv/receiver.json");
});

test("HEY-383: services that name different files are passed over, and differing work-tick units ask no other service", () => {
  const differing = home({ "acme-event-receiver.service": told("/srv/a.json"), "acme-tmp-prune.service": told("/srv/b.json") });
  assert.equal(found(differing), fallback(differing));
  const ticks = home({ "a-work-tick.service": told("/srv/a.json"), "b-work-tick.service": told("/srv/b.json"), "a-tmp-prune.service": told("/srv/a.json") });
  assert.equal(found(ticks), fallback(ticks));
  const agreeing = home({ "a-event-receiver.service": told("/srv/a.json"), "a-tmp-prune.service": told("/srv/a.json") });
  assert.equal(found(agreeing), "/srv/a.json");
});

test("HEY-383: a relative value, a kept copy, a unit that is not shipped and a name with no prefix answer nothing", () => {
  const root = home({
    "acme-work-tick.service": told("relative/host.json"),
    "acme-work-tick.service.bak-20261225": told("/srv/copy.json"),
    "other.service": told("/srv/other.json"),
    "work-tick.service": told("/srv/unprefixed.json"),
  });
  assert.equal(found(root), fallback(root));
});

test("HEY-383: a home with no systemd folder has no units", () => {
  const root = temporaryDirectory("host-install-units-none-");
  assert.equal(found(root), fallback(root));
});

test("HEY-383: the instance's host file is not read from a host:install unit", () => {
  const root = home({ "acme-work-tick.service": told("/srv/project.json") });
  assert.equal(instanceHostFilePath({}, root), fallback(root));
});
