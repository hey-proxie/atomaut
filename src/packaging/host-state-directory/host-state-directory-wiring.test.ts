/**
 * The reviewer state and the wake ledger read the host's `stateDir`, and a host that declares none resolves each to the default directory as before.
 * Nothing here reaches the network or a real `gh`.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { parseHostConfig, stateEntryPath } from "../../host/host-config.ts";
import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { ticketStateDirectoryOf } from "../../ticket-mode/jobserver/ticket-state-directory.ts";
import { parseTicketSettings } from "../../ticket-mode/settings/settings-parse.ts";
import { clones } from "../../ticket-mode/settings-view/settings-fixture.ts";
import { main } from "../../ticks/state-path-command.ts";
import { FIXTURE_HOME, FIXTURE_STATE_DIR, fixtureHost, SRC } from "./host-state-directory-wiring.test.support.ts";

/** Spelled here and not in the support file: the guard against spelling the state directory (HEY-127) reads a support file as product source. */
const DEFAULT_STATE = `${FIXTURE_HOME}/.local/state/atomaut`;

const host = (extra: Record<string, unknown>) => ({ ...JSON.parse(fixtureHost()), ...extra });

test("#2799: `stateEntryPath` is `stateFilePath`'s answer under a declared `stateDir` and the documented default otherwise", () => {
  assert.equal(stateEntryPath("drain", { host: host({ stateDir: FIXTURE_STATE_DIR }), home: FIXTURE_HOME }), `${FIXTURE_STATE_DIR}/drain`);
  assert.equal(stateEntryPath("drain", { host: host({}), home: FIXTURE_HOME }), `${DEFAULT_STATE}/drain`);
  assert.equal(stateEntryPath("", { host: host({}), home: "/root" }), "/root/.local/state/atomaut", "the home is the process's HOME, as the constants spelled it");
});

test("#2799: neither site spells the state directory in code, and the documented default is spelled once", () => {
  const CODE = /^\s*(?!\/\/|\*|\/\*)\S.*(?:\.cache\/(?:a11ign|atomaut)|\.local\b.*\batomaut\b)/;
  const spelling = (file: string) => readFileSync(join(SRC, file), "utf8").split("\n").filter((line) => CODE.test(line));
  const sites = ["ticket-mode/seat-prompt/reenqueue-state.ts", "ticket-mode/seat-prompt/handoff-queue.ts"];
  assert.equal(sites.length, 2, "POSITIVE CONTROL: the reviewer state and the wake ledger are scanned, so an empty offender list is not a scan of nothing");
  const offenders = sites.flatMap((file) => spelling(file).map((line) => `${file}: ${line.trim()}`));
  assert.deepEqual(offenders, [], "each of these still names the state directory instead of reading the host's");
  assert.equal(spelling("host/default-state-directory.ts").length, 1, "POSITIVE CONTROL: the scan does find the one spelling of the default, so an empty result above is not a scan that matches nothing");
});

const DEFAULT_READERS = async (home: string, stateDirectory?: string) => {
  const directory = stateDirectory === undefined ? {} : { stateDir: stateDirectory };
  const hostPath = join(temporaryDirectory("state-dir-readers-"), "host.json");
  writeFileSync(hostPath, JSON.stringify({ ...host(directory), clones }));
  const command = await inProcess(() => main(["lab-jobs"], { host: parseHostConfig(readFileSync(hostPath, "utf8")), home, env: {} }));
  return {
    stateEntryPath: stateEntryPath("", { host: host(directory), home, env: {} }),
    statePath: command.stdout.trimEnd().replace("/lab-jobs", ""),
    ticketStateDirectoryOf: ticketStateDirectoryOf({ ATOMAUT_HOST: hostPath }, home),
    settings: parseTicketSettings({ clones, ...directory }, { home }).stateDir,
  };
};
const everyReader = (directory: string) => ({ stateEntryPath: directory, statePath: directory, ticketStateDirectoryOf: directory, settings: directory });

test("HEY-569: with no `stateDir`, `stateEntryPath`, state:path, ticket mode's directory and the ticket settings all give one default", async () => {
  assert.deepEqual(await DEFAULT_READERS(FIXTURE_HOME), everyReader(`${FIXTURE_HOME}/.local/state/atomaut`));
});

test("HEY-569: with a `stateDir`, all four give that directory", async () => {
  assert.deepEqual(await DEFAULT_READERS(FIXTURE_HOME, FIXTURE_STATE_DIR), everyReader(FIXTURE_STATE_DIR));
});
