/** HEY-600: an update moves what the messaging and voice readers left in the default state directory into the one the host declares. */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join } from "node:path";
import { after, test } from "node:test";

import { migrateInstall } from "../tool-copy/tool-migrate.ts";
import type { Closing } from "./declared-state-migration.types.ts";
import { machine, serviceManager, update } from "./state-directory-migration.test.support.ts";

/** A host whose `stateDirectory` declaration is an absolute folder, a relative one or none, with what lays files in its two state directories. */
function declaredHost(stateDirectory: "declared" | "relative" | "none" = "declared") {
  const host = machine(null);
  const declared = join(host.home, "srv", "state");
  const declaration = { declared: { stateDir: declared }, relative: { stateDir: "srv/state" }, none: {} }[stateDirectory];
  writeFileSync(host.hostPath, JSON.stringify(declaration));
  const old = host.ticketDirectory("atomaut");
  return { ...host, declared, old };
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

const read = (path: string) => readFileSync(path, "utf8");
const isLink = (path: string) => lstatSync(path).isSymbolicLink();
/** The `lines` of an update that are about the two folders. */
const aboutState = (lines: readonly string[]) => lines.filter((line) => /\/(?:messaging|voice)\b|left-in-old/.test(line));

test("HEY-600: an update moves each entry of messaging/ and voice/ into the declared directory, leaves links that reach them, and a second update says nothing", () => {
  const host = declaredHost();
  const entries = ["messaging/ledger.jsonl", "messaging/offset.json", "voice/voiceprint.json", "voice/models/model.onnx"];
  for (const entry of entries) write(join(host.old, entry), entry);
  write(join(host.declared, "voice", "speech", "queue"), "kept");

  const lines = aboutState(update(host));

  assert.equal(lines.length, 4, lines.join("\n"));
  for (const entry of entries) {
    assert.equal(read(join(host.declared, entry)), entry);
    assert.equal(read(join(host.old, entry)), entry, "the old path reaches the file still");
  }
  assert.ok(isLink(join(host.old, "messaging", "ledger.jsonl")) && isLink(join(host.old, "voice", "models")));
  assert.equal(read(join(host.declared, "voice", "speech", "queue")), "kept");
  const messaging = join(host.declared, "messaging");
  assert.equal(statSync(messaging).mode & 0o777, 0o700, "chairman:queue add refuses a looser one");
  assert.deepEqual(aboutState(update(host)), []);
  assert.deepEqual(host.warned, []);
});

test("HEY-600: an entry at both paths keeps the declared one, and the old one is set aside at the top of the state directory", () => {
  const host = declaredHost();
  write(join(host.old, "messaging", "ledger.jsonl"), "old");
  write(join(host.declared, "messaging", "ledger.jsonl"), "declared");

  update(host);

  assert.equal(read(join(host.declared, "messaging", "ledger.jsonl")), "declared");
  const aside = readdirSync(host.declared).filter((name) => name.startsWith("left-in-old-"));
  assert.equal(aside.length, 1);
  assert.match(String(aside[0]), /-messaging-ledger\.jsonl$/);
  const setAside = join(host.declared, String(aside[0]));
  assert.equal(read(setAside), "old");
  assert.deepEqual(readdirSync(join(host.declared, "messaging")), ["ledger.jsonl"]);
});

test("HEY-600: one folder under two names is left as it is", () => {
  const host = declaredHost();
  write(join(host.declared, "messaging", "ledger.jsonl"), "one");
  mkdirSync(host.old, { recursive: true });
  symlinkSync(join(host.declared, "messaging"), join(host.old, "messaging"));

  assert.deepEqual(aboutState(update(host)), []);
  assert.equal(read(join(host.declared, "messaging", "ledger.jsonl")), "one");
  assert.equal(isLink(join(host.declared, "messaging", "ledger.jsonl")), false);
});

const short = mkdtempSync("/tmp/hey600-");
const closers: Closing[] = [];
after(() => {
  for (const close of closers) close();
  rmSync(short, { recursive: true, force: true });
});

test("HEY-600: a socket is passed over", async () => {
  const host = declaredHost();
  const socket = join(host.old, "voice", "helper.sock");
  mkdirSync(dirname(socket), { recursive: true });
  closers.push(await listeningAt(socket));
  assert.deepEqual(aboutState(update(host)), []);
  assert.equal(lstatSync(socket).isSocket(), true);
  const moved = join(host.declared, "voice", "helper.sock");
  assert.equal(existsSync(moved), false);
});

/** A server on the socket at `path`, reached through a short link: a socket's path has a length limit a temporary folder's exceeds. */
async function listeningAt(path: string): Promise<Closing> {
  symlinkSync(dirname(path), join(short, "l"));
  const server = createServer();
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(join(short, "l", basename(path)), done);
  });
  return () => {
    server.close();
  };
}

test("HEY-600: a move cut short after the rename is finished", () => {
  const host = declaredHost();
  const [old, next] = [join(host.old, "voice", "models"), join(host.declared, "voice", "models")];
  write(join(old, "model.onnx"), "model");
  mkdirSync(dirname(next), { recursive: true });
  symlinkSync(next, `${old}.moved-link`);
  renameSync(old, next);

  update(host);

  assert.equal(read(join(old, "model.onnx")), "model");
  assert.equal(existsSync(`${old}.moved-link`), false);
  rmSync(old);
});

for (const declaration of ["none", "relative"] as const) {
  test(`HEY-600: with ${declaration === "none" ? "no stateDir" : "a relative stateDir"} declared, nothing moves`, () => {
    const host = declaredHost(declaration);
    write(join(host.old, "messaging", "ledger.jsonl"), "stays");

    assert.deepEqual(aboutState(update(host)), []);
    assert.equal(isLink(join(host.old, "messaging", "ledger.jsonl")), false);
    assert.equal(existsSync(join(host.home, "srv")), false);
  });
}

test("HEY-600: another entry of the default folder is left where it is, and an empty one makes no folder", () => {
  const host = declaredHost();
  write(join(host.old, "tickets", "queue.json"), "queue");

  update(host);

  assert.equal(isLink(join(host.old, "tickets")), false);
  assert.equal(existsSync(join(host.declared, "tickets")), false);
  assert.equal(existsSync(join(host.declared, "messaging")), false);
});

test("HEY-600: the declared directory is the installed services' host file's, not the one the update was given", () => {
  const host = declaredHost("none");
  const services = join(host.home, "project.json");
  const declared = join(host.home, "srv", "services");
  writeFileSync(services, JSON.stringify({ stateDir: declared }));
  const unit = join(host.home, ".config", "systemd", "user", "acme-event-receiver.service");
  write(unit, `[Service]\nEnvironment=ATOMAUT_HOST=${services}\n`);
  write(join(host.old, "messaging", "ledger.jsonl"), "moved");

  update(host);

  assert.equal(read(join(declared, "messaging", "ledger.jsonl")), "moved");
});

test("HEY-600: the host file the update was given is read when neither a service nor the environment names one", () => {
  const host = declaredHost();
  write(join(host.old, "messaging", "ledger.jsonl"), "moved");
  const services = serviceManager(host.home, host.hostPath);
  const tool = join(host.home, ".agent-org", "tool");

  migrateInstall({
    oldRoot: join(tool, "versions", "v0.1.0"), tool, home: host.home, env: {}, services: { ...services, env: { PATH: services.env.PATH } },
    hostPath: host.hostPath, binDir: join(host.home, "bin"), warn: () => {},
  });

  assert.equal(read(join(host.declared, "messaging", "ledger.jsonl")), "moved");
});
