/**
 * A SUITE'S ONE-SHOT `rstest` STARTS ITSELF AGAIN UNDER A LEASE (HEY-546). A driver calls what the rstest configs call, on a made-up desk on a served socket and a slot folder of its own: it is this run that is started
 * again, with its flags, its output, its exit status, and the signals sent to the process that was started.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { present } from "../../lib/present.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { closedAfter, madeUpDesk, socketStateDirectory } from "../../ticket-mode/jobserver/desk.test.support.ts";
import { jobserverSocket, serveJobserver } from "../../ticket-mode/jobserver/socket.ts";
import { environment, freshIn, killAll, until } from "../slot-ceiling/slot-ceiling.test.support.ts";
import type { Leased } from "./leased-run.e2e.types.ts";

const LEASED_START = fileURLToPath(new URL("../../suite-slots/leased-start.ts", import.meta.url));
/** A driver that asks as `rstest` with `words`. It prints, and then waits for `<its first argument>` to be there before it ends with status 7. */
const driverOf = (words: readonly string[]): string => `import { existsSync, renameSync, writeFileSync } from "node:fs";
import { leaseSuiteRun } from ${JSON.stringify(pathToFileURL(LEASED_START).href)};
await leaseSuiteRun(${JSON.stringify(["node", "rstest", ...words])});
const [seen] = process.argv.slice(2);
console.log("lease " + process.env.ATOMAUT_BUDGET_RUN, "marker " + process.env.ATOMAUT_LEASED_START, "flags " + process.execArgv.join(" "));
writeFileSync(seen + ".part", String(process.pid));
renameSync(seen + ".part", seen);
setInterval(() => { if (existsSync(seen + ".go")) process.exit(7); }, 20);
`;

const scratch = temporaryDirectoryForFile("leased-run-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

/** The driver of `words`, started with no lease on a made-up host, once the run under the lease has written where it is. */
async function leasedRun(words: readonly string[] = ["run"]): Promise<Leased> {
  const state = socketStateDirectory();
  const directory = fresh("run");
  writeFileSync(join(directory, "host.json"), JSON.stringify({ stateDir: state, clones: { fixture: directory } }));
  writeFileSync(join(directory, "driver.mjs"), driverOf(words));
  const { desk } = madeUpDesk();
  const served = await serveJobserver(jobserverSocket(state), desk);
  closedAfter(() => served.close());
  const seen = join(directory, "seen");
  const given = { ...environment(join(directory, "slots")), ATOMAUT_HOST: join(directory, "host.json"), ATOMAUT_TICKET_HOST: undefined, ATOMAUT_BUDGET_RUN: undefined, ATOMAUT_BUDGET_JOBS: undefined, ATOMAUT_RUN_UNIT: "", CI: undefined };
  const run = spawn(process.execPath, ["--no-deprecation", join(directory, "driver.mjs"), seen], { env: given, stdio: ["ignore", "pipe", "inherit"], detached: true });
  started.push(run);
  let said = "";
  run.stdout.on("data", (text) => { said += text; });
  const exit = new Promise<number | null>((done) => run.once("close", done));
  await until("the run under the lease to start", () => existsSync(seen));
  return { desk, run, exit, seen, said: () => said, inner: Number(readFileSync(seen, "utf8")) };
}

const isRunning = (pid: number): boolean => existsSync(`/proc/${pid}`);

const SKIP = { skip: process.platform === "linux" ? false : "a lease is asked for on Linux only" };

test("a whole run is started again under a lease `suite`, with its flags, its output and its exit status", SKIP, async () => {
  const leased = await leasedRun();
  assert.notEqual(leased.inner, leased.run.pid);
  assert.deepEqual(leased.desk.leases().map((lease) => lease.name), ["suite"]);
  writeFileSync(`${leased.seen}.go`, "");
  assert.equal(await leased.exit, 7);
  assert.match(leased.said(), /lease \d+:suite marker undefined flags --no-deprecation/);
  assert.equal(present(leased.said().match(/^lease /gm), "the lease lines the run printed").length, 1, "the started process does not go on to run it too");
  await until("the lease to be given back", () => leased.desk.leases().length === 0);
});

test("HEY-599: a run without the word `run` is started again under the lease too, and its exit status comes back", SKIP, async () => {
  const leased = await leasedRun([]);
  assert.notEqual(leased.inner, leased.run.pid);
  assert.deepEqual(leased.desk.leases().map((lease) => lease.name), ["suite"]);
  writeFileSync(`${leased.seen}.go`, "");
  assert.equal(await leased.exit, 7);
  await until("the lease to be given back", () => leased.desk.leases().length === 0);
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  test(`${signal} sent to the started process alone ends the run under the lease`, SKIP, async () => {
    const leased = await leasedRun();
    leased.run.kill(signal);
    await until("the run under the lease to end", () => !isRunning(leased.inner));
    assert.notEqual(await leased.exit, 7, "it did not get to its own end");
    await until("the lease to be given back", () => leased.desk.leases().length === 0);
  });
}
