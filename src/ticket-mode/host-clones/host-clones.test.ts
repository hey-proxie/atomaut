/**
 * HEY-706: `clones` was read at the start only, so the key added by hand for the renamed repository did nothing until a restart.
 */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { REPO } from "../../project/project-identity.ts";
import { logged } from "../fixtures/pool-base-merge-fixture.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { loadReviewerGate } from "../reviewer-port/reviewer-port.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { refreshHostClones } from "./host-clones.ts";

const OLD = { "announcement-emulator": "/repos/announcement-emulator" };
const BOTH = { ...OLD, foresay: "/repos/announcement-emulator" };

/** A host file on disk, and a pool's settings read from `clones`. */
function hostFile(clones: Record<string, string> = OLD) {
  const path = join(temporaryDirectory("host-clones-"), "host.json");
  const write = (value: unknown): void => writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
  write({ clones });
  const context = { hostFile: path, settings: parseTicketSettings({ clones, stateDir: "/state", tickets: {} }) };
  return { path, write, context };
}

test("HEY-706: a key added, changed or removed in the host file is taken up in the settings' own record", async () => {
  const { write, context } = hostFile();
  const held = context.settings.clones;
  write({ clones: BOTH });
  await refreshHostClones(context);
  assert.deepEqual(held, BOTH);
  write({ clones: { foresay: "/repos/foresay" } });
  await refreshHostClones(context);
  assert.deepEqual(held, { foresay: "/repos/foresay" });
  assert.equal(context.settings.clones, held, "changed in place, so every holder of it sees the change");
});

test("HEY-706: the file is read as the settings read it at the start", async () => {
  const clones = { foresay: "/repos/foresay", lab: "/repos/lab" };
  const { context } = hostFile(clones);
  (context.settings.clones as Record<string, string>).gone = "/repos/gone";
  await refreshHostClones(context);
  assert.deepEqual(context.settings.clones, parseTicketSettings({ clones, stateDir: "/state", tickets: {} }).clones);
});

/** What the board says while it reads `context`'s host file twice. */
const saidReading = (context: Parameters<typeof refreshHostClones>[0]): Promise<string> => logged(async () => {
  await refreshHostClones(context);
  await refreshHostClones(context);
});

const timesSaid = (said: string): number => said.split("keeps the ones it has").length - 1;

test("HEY-706: a file that is unreadable, half written, relative or empty keeps the last good clones, and each reason is said once", async () => {
  const { path, write, context } = hostFile();
  for (const bad of ['{"clones": {', JSON.stringify({ clones: { a: "relative" } }), JSON.stringify({ clones: {} })]) {
    write(bad);
    assert.deepEqual([timesSaid(await saidReading(context)), context.settings.clones], [1, OLD], bad);
  }
  write({});
  assert.equal(timesSaid(await saidReading(context)), 0, "no clones at all is the same reason as an empty one");
  rmSync(path);
  assert.equal(timesSaid(await saidReading(context)), 1);
  write({ clones: OLD });
  await refreshHostClones(context);
  rmSync(path);
  assert.equal(timesSaid(await saidReading(context)), 1, "a reason that comes back after a good read is said again");
  assert.deepEqual(context.settings.clones, OLD);
});

test("HEY-706: a pool whose host file gains a key while it runs starts the reviewer on the next pass", async () => {
  await loadReviewerGate();
  const { path, write } = hostFile();
  const owner = REPO.split("/", 1)[0];
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(`${owner}/foresay`, 557, { head: "h1", body: "", settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const fixture = poolFixture({ keys: ["NBF-1"], clones: OLD, tickets: { reviewer: "atomic", drafts: false } });
  const pool = fixture.restart({ codeHost: host, reviewer, hostFile: path });
  await pool.startGreenReviewers();
  assert.deepEqual(reviewer.started, []);
  write({ clones: BOTH });
  await pool.startGreenReviewers();
  assert.deepEqual(reviewer.started.map(({ pr }) => pr), [url]);
});
