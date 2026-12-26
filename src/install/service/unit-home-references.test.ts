// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a temporary home and a recording systemctl; nothing is spawned
/** HEY-258: a unit left naming the tool's old home is re-pointed at the new one, only for a path that is gone there and stands here. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { repointUnitHomes } from "./unit-home-references.ts";
import { migrateInstall } from "../tool-copy/tool-migrate.ts";
import type { ServiceDependencies } from "../service.ts";
import type { UpdateOutcome } from "./unit-home-references.types.ts";
import { COMMANDS } from "../../commands.ts";

type Rig = ReturnType<typeof movedHome>;

/** A home where the tool moved: `~/.atomaut/host.json` stands, and `~/.agent-org` still stands with only two status files. */
function movedHome() {
  const home = temporaryDirectory("unit-home-");
  const put = (path: string, text: string): string => {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(join(home, path), text);
    return join(home, path);
  };
  put(".agent-org/herdr-status.json", "{}");
  put(".agent-org/update-status.json", "{}");
  put(".atomaut/host.json", "{}");
  put(".atomaut/tool/current/bin", "");
  const ran: string[] = [];
  const warned: string[] = [];
  const services = { platform: "linux" as const, home, run: (file: string, arguments_: string[]) => { ran.push([file, ...arguments_].join(" ")); return { status: 0, stdout: "", stderr: "" }; } };
  const unit = (name: string, text: string) => put(join(".config/systemd/user", name), text);
  const repoint = (platform: NodeJS.Platform = "linux") => repointUnitHomes({ ...services, platform }, (line) => { warned.push(line); });
  return { home, put, unit, repoint, ran, warned, services };
}

const copies = (file: string): string[] => readdirSync(dirname(file)).filter((name) => name.includes(".bak-"));

test("a unit naming the gone host file is rewritten, its old copy kept and its mode kept", () => {
  const rig = movedHome();
  const text = `[Service]\nEnvironment=ATOMAUT_HOST=${rig.home}/.agent-org/host.json\nExecStart=/usr/bin/node "${rig.home}/.agent-org/tool/current/bin" run\nEnvironment=OTHER=%h/.agent-org/host.json\n`;
  const file = rig.unit("a11ign-trace-weekly.service", text);
  chmodSync(file, 0o600);
  const lines = rig.repoint();
  assert.equal(readFileSync(file, "utf8"), text.replaceAll(".agent-org", ".atomaut"));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const copyPath = join(dirname(file), copies(file)[0]);
  assert.equal(readFileSync(copyPath, "utf8"), text);
  assert.equal(lines.length, 1);
});

test("a drop-in is rewritten too", () => {
  const rig = movedHome();
  const file = rig.unit("x.service.d/host.conf", `[Service]\nEnvironment="ATOMAUT_HOST=${rig.home}/.agent-org/host.json"\n`);
  assert.equal(rig.repoint().length, 1);
  assert.equal(readFileSync(file, "utf8"), `[Service]\nEnvironment="ATOMAUT_HOST=${rig.home}/.atomaut/host.json"\n`);
});

test("left as they are: a path that still stands, one the new home lacks, a project's own folder, a look-alike, the bare old home and a comment", () => {
  const rig = movedHome();
  const text = [
    `Environment=A=${rig.home}/.agent-org/herdr-status.json`,
    `Environment=B=${rig.home}/.agent-org/absent.json`,
    `Environment=C=${rig.home}/repos/witness/.agent-org/host.json`,
    `Environment=D=/mnt${rig.home}/.agent-org/host.json`,
    `Environment=E=${rig.home}/.agent-org-other/host.json`,
    `WorkingDirectory=${rig.home}/.agent-org`,
    `# was ${rig.home}/.agent-org/host.json`,
    `; was %h/.agent-org/host.json`,
    ""].join("\n");
  const file = rig.unit("kept.service", text);
  assert.deepEqual(rig.repoint(), []);
  assert.equal(readFileSync(file, "utf8"), text);
  assert.deepEqual([copies(file), rig.warned], [[], []]);
});

test("a second pass changes nothing", () => {
  const rig = movedHome();
  rig.unit("x.service", `Environment=ATOMAUT_HOST=%h/.agent-org/host.json\n`);
  rig.repoint();
  assert.deepEqual(rig.repoint(), []);
});

test("a linked unit is not written through or replaced, and is said", () => {
  const rig = movedHome();
  const text = `Environment=ATOMAUT_HOST=%h/.agent-org/host.json\n`;
  const target = rig.put("checkout/linked.service", text);
  mkdirSync(join(rig.home, ".config/systemd/user"), { recursive: true });
  symlinkSync(target, join(rig.home, ".config/systemd/user/linked.service"));
  assert.deepEqual(rig.repoint(), []);
  assert.equal(readFileSync(target, "utf8"), text);
  assert.equal(rig.warned.length, 1);
});

test("a drop-in in a linked directory is not written through, and is said", () => {
  const rig = movedHome();
  const text = `Environment=ATOMAUT_HOST=%h/.agent-org/host.json\n`;
  const target = rig.put("checkout/x.service.d/host.conf", text);
  mkdirSync(join(rig.home, ".config/systemd/user"), { recursive: true });
  symlinkSync(dirname(target), join(rig.home, ".config/systemd/user/x.service.d"));
  assert.deepEqual(rig.repoint(), []);
  assert.deepEqual([readFileSync(target, "utf8"), copies(target)], [text, []]);
  assert.equal(rig.warned.length, 1);
});

test("an alias of a unit in the same directory is passed over without a warning, and its unit is re-pointed", () => {
  const rig = movedHome();
  const file = rig.unit("b.service", `Environment=ATOMAUT_HOST=%h/.agent-org/host.json\n`);
  symlinkSync(file, join(dirname(file), "a.service"));
  assert.equal(rig.repoint().length, 1);
  assert.match(readFileSync(file, "utf8"), /\.atomaut/);
  assert.deepEqual(rig.warned, []);
});

test("a unit that cannot be read is said, and the others are still re-pointed", () => {
  const rig = movedHome();
  mkdirSync(join(rig.home, ".config/systemd/user/a.service"), { recursive: true });
  const file = rig.unit("b.service", `Environment=ATOMAUT_HOST=%h/.agent-org/host.json\n`);
  assert.equal(rig.repoint().length, 1);
  assert.match(readFileSync(file, "utf8"), /\.atomaut/);
  assert.match(rig.warned[0], /a\.service was not re-pointed/);
});

test("macOS and a home with no systemd directory have nothing to do", () => {
  const rig = movedHome();
  assert.deepEqual(rig.repoint(), []);
  const file = rig.unit("x.service", `Environment=ATOMAUT_HOST=%h/.agent-org/host.json\n`);
  assert.deepEqual(rig.repoint("darwin"), []);
  assert.match(readFileSync(file, "utf8"), /\.agent-org/);
});

const write = (path: string, text: string): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };

/** `migrateInstall` over the home of `rig`, whose units are written to its disk, and the `daemon-reload` calls it made. */
function update(rig: Rig): UpdateOutcome {
  const read = (path: string): string | null => (existsSync(path) ? readFileSync(path, "utf8") : null);
  const hostPath = join(rig.home, ".atomaut", "host.json");
  const services: ServiceDependencies = { ...rig.services, env: { ATOMAUT_HOST: hostPath }, uid: 1000, node: "/node", toolRoot: "/tool", exists: existsSync, read, write, commands: COMMANDS, user: "alice" };
  const tool = join(rig.home, ".atomaut", "tool");
  const before = rig.ran.length;
  const lines = migrateInstall({ oldRoot: join(tool, "versions", "v0.1.0"), tool, home: rig.home, env: {}, services, hostPath, binDir: join(rig.home, "bin"), warn: () => undefined });
  return { lines, reloads: rig.ran.slice(before).filter((call) => call === "systemctl --user daemon-reload").length };
}

const STALE = (home: string): string => `Environment=ATOMAUT_HOST=${home}/.agent-org/host.json\n`;

test("an update re-points a unit that is not one of the tool's own, and tells systemd once when it rewrites the tool's units too", () => {
  const rig = movedHome();
  const file = rig.unit("a11ign-trace-weekly.service", STALE(rig.home));
  rig.unit("atomaut-instance.service", "[Service]\nExecStart=/an/older/release\n");
  const { lines, reloads } = update(rig);
  assert.ok(lines.some((line) => line.startsWith("rewrote ")), "one of the tool's units was rewritten in the same pass");
  assert.ok(lines.some((line) => line.startsWith(`pointed ${file} `)), lines.join("\n"));
  assert.match(readFileSync(file, "utf8"), /\.atomaut\/host\.json/);
  assert.equal(reloads, 1);
});

test("an update tells systemd once when only a stale unit changed, and not at all when nothing did", () => {
  const rig = movedHome();
  update(rig);
  assert.equal(update(rig).reloads, 0);
  rig.unit("a11ign-trace-weekly.service", STALE(rig.home));
  assert.equal(update(rig).reloads, 1);
});

test("HEY-280: once the old home is only the link a move leaves, a unit that names it is still re-pointed", () => {
  const rig = movedHome();
  update(rig);
  assert.ok(lstatSync(join(rig.home, ".agent-org")).isSymbolicLink());
  const file = rig.unit("a11ign-trace-weekly.service", `${STALE(rig.home)}WorkingDirectory=${rig.home}/.agent-org\n`);
  update(rig);
  assert.equal(readFileSync(file, "utf8"), `${STALE(rig.home)}WorkingDirectory=${rig.home}/.agent-org\n`.replaceAll(".agent-org", ".atomaut"));
});
