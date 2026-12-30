/** module: the board's own pass reads an idle run's files, starts the waiting ticket, and takes the files back before it wakes the worker (HEY-595). */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { clearRunDirectory } from "../pool-prepare/pool-prepare/run-folder.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { gitHolding } from "./release-fixture.test.support.ts";

const NAME = herdrName("NBF-1");
const PANE = "w1:p1";
const REPO = "nbl-ui-netbox";
const FILE = `${REPO}:src/session.ts`;
const PULL = "https://github.com/x/nbl-ui-netbox/pull/283";
const T0 = Date.UTC(2026, 11, 29, 10, 0, 0);
const MINUTE = 60_000;

test("HEY-595: the pass releases a waiting run's file, starts the ticket behind it, and tells the woken worker the file is still out", async () => {
  let clock = T0;
  let job = "running";
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], now: () => clock });
  const pool = made.restart({ codeHost: createFakeCodeHost(), git: gitHolding(), waitSeams: { fleetJobStatus: async () => JSON.stringify({ id: "fj-1", state: job }) } });
  const patch = (key: string, fields: object) => made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => (entry.ticket.key === key ? { ...entry, projectRepo: REPO, ...fields } : entry)) });
  const pass = async () => { clock += MINUTE; await pool.tick(); await poolWorkSettled(); };
  patch("NBF-1", { paths: [FILE], regionPaths: [] });
  patch("NBF-2", { paths: [FILE], regionPaths: [] });
  await pass();
  made.status.set(NAME, "working");
  await pass();
  assert.equal(made.entry("NBF-2").phase, "queued", "held by the run at work");

  mkdirSync(join(made.settings.worktreeRoot, "NBF-1", REPO, ".git"), { recursive: true });
  patch("NBF-1", { opened: [{ repo: REPO, url: PULL }], pullStates: { [PULL]: "merged" } });
  const outcome = join(ticketDirectory(made.settings, "NBF-1"), "outcome.json");
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "captures", waitingOn: [{ fleetJob: "fj-1" }] }));
  utimesSync(outcome, new Date(clock), new Date(clock));
  made.status.set(NAME, "idle");
  for (let count = 0; count < 4; count += 1) await pass();
  assert.deepEqual(made.entry("NBF-1").fileRelease?.released, [FILE]);
  assert.notEqual(made.entry("NBF-2").phase, "queued", "started by itself");

  made.status.set(herdrName("NBF-2"), "working");
  job = "done";
  for (let count = 0; count < 3; count += 1) await pass();
  const promptsSent = () => made.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && arguments_.includes(PANE)).map((arguments_) => String(arguments_.at(-1)));
  assert.match(promptsSent().join("\n"), /src\/session\.ts is with NBF-2\. Do not edit them/);
  assert.deepEqual(made.entry("NBF-1").fileRelease?.out, [{ path: FILE, key: "NBF-2" }]);

  const declare = (waitingOn: object[]) => {
    writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the file", waitingOn }));
    utimesSync(outcome, new Date(clock), new Date(clock));
  };
  made.status.set(NAME, "working");
  await pass();
  declare([{ file: FILE }]);
  made.status.set(NAME, "idle");
  for (let count = 0; count < 3; count += 1) await pass();
  assert.equal(made.entry("NBF-1").working?.woke, undefined, "not woken while the other run holds it");
  assert.equal(made.entry("NBF-1").working?.waitText, `Waiting on the file ${FILE} (with NBF-2)`, "the wait reads who has that file");
  patch("NBF-2", { paths: [`${REPO}:src/other.ts`] });
  for (let count = 0; count < 3; count += 1) await pass();
  assert.match(promptsSent().join("\n"), /src\/session\.ts is yours again/);
});

test("HEY-595: a run that starts again keeps no mark of the last one", () => {
  const made = poolFixture({ keys: ["NBF-1"] });
  const directory = ticketDirectory(made.settings, "NBF-1");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "released-files.json"), "{}\n");
  clearRunDirectory({ deps: { pluginRecord: join(made.root, "none.json") }, settings: made.settings } as Parameters<typeof clearRunDirectory>[0], made.root, directory);
  assert.equal(existsSync(join(directory, "released-files.json")), false);
});
