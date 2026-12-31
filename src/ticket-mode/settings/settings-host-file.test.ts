/**
 * Where the host file is read from, and the instance name and id an install gets from it.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { HOST_FILE_ENV } from "../jobserver/ticket-state-directory.ts";
import { clones } from "../settings-view/settings-fixture.ts";
import { readTicketSettings } from "./host-file-reading.ts";
import { claimantOf, instanceIdOf } from "./instance-identity.ts";
import { parseTicketSettings } from "./settings-parse.ts";
import type { TicketSettingsRefusalError } from "./settings-refusal.ts";

/**
 * The host file read from the default path, with the environment given: the path asked for is ~/.atomaut/host.json, and the three clones are read.
 * @param environment the environment the read gets
 * @param home the home folder the default path is under
 */
function assertDefaultHostFileRead(environment: Record<string, string | undefined>, home: string): void {
  const seen: string[] = [];
  const read = readTicketSettings(environment, (path) => { seen.push(path); return JSON.stringify({ clones }); }, home);
  assert.deepEqual(seen, [join(home, ".atomaut", "host.json")], JSON.stringify(environment));
  assert.equal(Object.keys(read.clones).length, 3);
}

test("with $ATOMAUT_HOST unset or empty, the host file is ~/.atomaut/host.json", () => {
  const home = "/home/me";
  for (const environment of [{}, { [HOST_FILE_ENV]: "" }]) assertDefaultHostFileRead(environment, home);
  assert.throws(() => readTicketSettings({}, () => { throw new Error("ENOENT"); }, home), (error: TicketSettingsRefusalError) => error.field === HOST_FILE_ENV && /\.atomaut\/host\.json, which cannot be read/.test(error.message));
});

test("a set $ATOMAUT_HOST is the file it names, and an unreadable one is refused by name and never falls back to ~/.atomaut", () => {
  const seen: string[] = [];
  assert.throws(() => readTicketSettings({ [HOST_FILE_ENV]: "/nope" }, (path) => { seen.push(path); throw new Error("ENOENT"); }, "/home/me"), /cannot be read/);
  assert.deepEqual(seen, ["/nope"]);
  assert.throws(() => readTicketSettings({ [HOST_FILE_ENV]: "/h" }, () => "{not json"), /not valid JSON/);
  const read = readTicketSettings({ [HOST_FILE_ENV]: "/h" }, () => JSON.stringify({ clones, projects: [], primary: "x", gh: {} }));
  assert.equal(Object.keys(read.clones).length, 3, "the org's own host keys sit beside `clones` and are ignored");
});

test("A11-149: tickets.instance names this instance, and defaults to the machine's host name with the characters a claim may not hold made hyphens", () => {
  assert.equal(parseTicketSettings({ clones, tickets: { instance: "work.mac_1-a" } }, { home: "/home/me" }).instance, "work.mac_1-a");
  assert.equal(parseTicketSettings({ clones }, { home: "/home/me", machine: "Anna's MacBook Pro" }).instance, "Anna-s-MacBook-Pro");
  assert.equal(parseTicketSettings({ clones }, { home: "/home/me", machine: "x".repeat(60) }).instance.length, 40, "a host name is cut to 40 characters");
  assert.equal(parseTicketSettings({ clones }, { home: "/home/me", machine: "" }).instance, "machine", "a machine with no host name is named machine");
});

/**
 * The id an install keeps in its state folder is eight hex characters, the same on every read, and another install has its own.
 * @param first the state folder of the install
 * @param second the state folder of another install
 */
function assertOneIdPerInstall(first: string, second: string): void {
  const id = instanceIdOf(first);
  assert.match(id, /^[0-9a-f]{8}$/);
  assert.equal(instanceIdOf(first), id, "the same install reads the same id again");
  assert.notEqual(instanceIdOf(second), id, "another install has its own");
  const settings = parseTicketSettings({ clones, stateDir: first, tickets: { instance: "MacBook" } }, { home: "/home/me" });
  assert.equal(claimantOf(settings), `MacBook.${id}`, "the claimant is the name and the id");
}

test("A11-149: an install keeps one eight-character id in its state directory, and two state directories are two installs", () => {
  const first = mkdtempSync(join(tmpdir(), "instance-id-"));
  const second = mkdtempSync(join(tmpdir(), "instance-id-"));
  try {
    assertOneIdPerInstall(first, second);
  } finally {
    rmSync(first, { recursive: true, force: true });
    rmSync(second, { recursive: true, force: true });
  }
});
