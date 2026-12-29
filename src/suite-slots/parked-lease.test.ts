/** How a suite asks to start: its lease put to the board with the op `suite`, and what it does when no board answers (HEY-552). Every case has a socket path of its own, and no program is started. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { hostSample } from "../ticket-mode/host-pressure/samples.test.support.ts";
import type { JobserverClient, Released } from "../ticket-mode/jobserver/index.types.ts";
import { jobserverSocket } from "../ticket-mode/jobserver/socket.ts";
import { admitSuite, leasePidOf } from "./parked-lease.ts";
import type { AdmissionRequest } from "./parked-lease.types.ts";
import { waitersIn } from "./suite-slot-record.ts";
import type { ToldWhy } from "./suite-slot-wait-report.types.ts";

const LEASED = { ATOMAUT_BUDGET_RUN: "41:check" };
const calm = async () => ({ sample: hostSample(), state: { state: "calm" as const, why: "nothing is stalling", quiet: 0 } });

/** A request of a run with a lease, on a host file whose socket is there, and the `changes` a case makes to it. */
function request(changes: Partial<AdmissionRequest> = {}): AdmissionRequest {
  const state = temporaryDirectory("admit-");
  const file = join(state, "host.json");
  writeFileSync(file, JSON.stringify({ stateDir: state }));
  writeFileSync(jobserverSocket(state), "");
  return { env: { ...LEASED, ATOMAUT_HOST: file }, dir: temporaryDirectory("admit-slots-"), label: "x", write: () => {}, pollMs: 5, reportMs: 60_000, look: calm, sleep: async () => {}, ...changes };
}

/** A board that answers `answer` to the op `suite` after saying each of `waits`, and what it was asked and told to do. */
function board(answer: Released, waits: readonly string[] = []) {
  const calls: unknown[] = [];
  const client = {
    suite: async (pid: number, onWaiting: ToldWhy) => {
      calls.push(["suite", pid]);
      for (const each of waits) onWaiting(each);
      return answer;
    },
    unref: () => { calls.push("unref"); },
    close: () => { calls.push("close"); },
  } as unknown as JobserverClient;
  return { calls, connect: async () => client };
}

test("the pid of the lease is the one the `budget run` names", () => {
  assert.deepEqual([leasePidOf(LEASED), leasePidOf({}), leasePidOf({ ATOMAUT_BUDGET_RUN: "" })], [41, null, null]);
});

test("a run with a lease asks the board for its suite, keeps the connection without being kept alive by it, and closes it when the suite ends", async () => {
  const served = board({ ok: true });
  const admission = await admitSuite(request({ connect: served.connect }));
  assert.deepEqual(served.calls, [["suite", 41], "unref"]);
  assert.equal(admission.waited(), null);
  admission.release();
  assert.deepEqual(served.calls, [["suite", 41], "unref", "close"]);
});

test("a run the board says waits prints why, and how long it waited is answered", async () => {
  const served = board({ ok: true }, ["waits for memory: made up"]);
  const said: string[] = [];
  let at = 0;
  const admission = await admitSuite(request({ connect: served.connect, write: (text) => { said.push(text); }, now: () => (at += 1000) }));
  assert.match(said.join(""), /this test suite waits to start \(waited 0m0\ds\): waits for memory: made up/);
  assert.ok((admission.waited() ?? 0) > 0);
  admission.release();
});

test("a board that knows no such lease or op stops no run that has a lease", async () => {
  const served = board({ ok: false, reason: "unknown op" });
  await assert.doesNotReject(admitSuite(request({ connect: served.connect })));
  assert.deepEqual(served.calls, [["suite", 41], "unref"]);
});

test("a board that does not answer is tried ten times a second apart, and then this machine's figures decide", async () => {
  const pauses: number[] = [];
  let tries = 0;
  const connect = async (): Promise<never> => {
    tries += 1;
    throw new Error("away");
  };
  const admission = await admitSuite(request({ connect, sleep: async (ms) => { pauses.push(ms); } }));
  assert.equal(tries, 10);
  assert.deepEqual(pauses, Array.from({ length: 9 }, () => 1000));
  admission.release();
});

test("a signal that aborts the wait closes the connection, which withdraws the ask, and leaves no record of a wait", async () => {
  const ending = new AbortController();
  const connection = new AbortController();
  const client = {
    suite: (_pid: number, onWaiting: ToldWhy) => new Promise<never>((_, reject) => {
      connection.signal.addEventListener("abort", () => reject(new Error("closed")));
      onWaiting("waits: made up");
      ending.abort();
    }),
    close: () => { connection.abort(); },
  } as unknown as JobserverClient;
  const asking = request({ connect: async () => client, signal: ending.signal });
  await assert.rejects(admitSuite(asking), { name: "AbortError" });
  assert.deepEqual(waitersIn(asking.dir), []);
});

test("a signal that aborts while the board is being reached ends the wait, and the board is asked nothing", async () => {
  const ending = new AbortController();
  const served = board({ ok: true });
  const connect = async (): Promise<JobserverClient> => {
    ending.abort();
    return await served.connect();
  };
  await assert.rejects(admitSuite(request({ connect, signal: ending.signal })), { name: "AbortError" });
  assert.deepEqual(served.calls, ["close"]);
});
