/** HEY-338: the board sends its figures on the minute it keeps runs capped, asking nothing of another service */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";

import { hostSample } from "../host-pressure/samples.test.support.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { keepAnswer } from "../retro-figures/kept-answers.ts";
import { ask, lease } from "./budget-figures.test.support.ts";
import { answerOf } from "./flow-figures.test.support.ts";
import { flowReadsSettled } from "./flow-reads.ts";
import { publishBoardFigures } from "./publish.ts";
import type { Listening, Run } from "./publish.types.ts";

/** A stand-in store that answers `status` and keeps each request's body. It holds the process open for nothing. */
async function store(status = 204) {
  const bodies: string[] = [];
  let reply = status;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    request.on("end", () => { bodies.push(Buffer.concat(chunks).toString("latin1")); response.writeHead(reply).end(); });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.unref();
  return { bodies, answer: (next: number) => { reply = next; }, url: `http://127.0.0.1:${(server.address() as Listening).port}` };
}

/** A function that does nothing, which a stand-in service is made of. */
const NOTHING = (): void => {};

/** A function that throws that `service` was asked, whatever is asked of it. */
const asked = (service: string) => (): never => { throw new Error(`${service} was asked`); };

/** A tracker, code host or herdr, the `service`, that throws whatever is asked of it. */
const untouchable = <T>(service: string): T => new Proxy(NOTHING, { get: () => asked(service), apply: asked(service) }) as T;

/** A board that sends to `metrics`, with no tracker, code host or herdr to ask, and the `seams` given. */
function board(metrics: string | null, seams: Partial<PoolDependencies> = {}) {
  const made = poolFixture(metrics === null ? {} : { tickets: { monitoring: { metrics } } });
  return made.restart({ ...seams, source: untouchable<PoolDependencies["source"]>("the tracker"), codeHost: untouchable<PoolDependencies["codeHost"]>("the code host"), herdr: untouchable<PoolDependencies["herdr"]>("herdr") });
}

/** How many requests `run` makes, none of which leaves the process. */
async function fetchesDuring(run: Run): Promise<number> {
  const counted = countingFetch();
  try {
    await run();
    return counted.count();
  } finally {
    counted.restore();
  }
}

/** Put a `fetch` that sends nothing in place of the real one, until `restore`; `count` says how often it was asked. */
function countingFetch() {
  const realFetch = globalThis.fetch;
  let fetched = 0;
  Object.assign(globalThis, { fetch: (() => { fetched += 1; return Promise.resolve(new Response()); }) as typeof fetch });
  return { count: () => fetched, restore: () => { Object.assign(globalThis, { fetch: realFetch }); } };
}

test("HEY-338: one request a pass, asking nothing of the tracker, the code host or herdr", async () => {
  const { url, bodies } = await store();
  const pool = board(url);
  const lines = await logged(async () => { await pool.keepRunsCapped(); await pool.keepRunsCapped(); });
  assert.equal(bodies.length, 2);
  for (const name of ["atomaut_slots_used", "atomaut_slots_total", "atomaut_runs", "atomaut_tickets_queued", "atomaut_tickets_held"]) assert.ok(bodies[0].includes(name), name);
  assert.doesNotMatch(bodies[0], /NBF-1/);
  assert.deepEqual(lines.filter((line) => line.includes("monitoring:")), []);
});

test("HEY-496: with a host view and waits it is still one request a pass, asking nothing of another service, and a name that has gone is sent as 0 until a send gets through", async () => {
  const stand = await store();
  let ledger = [lease({ name: "gone-build" })];
  const pool = board(stand.url, { hostView: () => ({ sample: hostSample(), state: null, ledger, peaks: {}, runs: 0 }), budgetWaits: () => [ask({ freeJobs: 0 })] });
  const lines = await logged(async () => {
    await pool.keepRunsCapped();
    ledger = [];
    stand.answer(500);
    await pool.keepRunsCapped();
    stand.answer(204);
    await pool.keepRunsCapped();
    await pool.keepRunsCapped();
  });
  assert.equal(stand.bodies.length, 4);
  assert.deepEqual(stand.bodies.map((body) => body.includes("gone-build")), [true, true, true, false]);
  assert.ok(stand.bodies[0].includes("atomaut_core_waits"));
  assert.equal(lines.filter((line) => line.includes("could not be sent")).length, 1);
});

test("HEY-338: with no tickets.monitoring.metrics nothing is sent", async () => {
  assert.equal(await fetchesDuring(() => board(null).keepRunsCapped()), 0);
});

test("HEY-338: a refused send rejects nothing and is logged once until one gets through", async () => {
  const { url, bodies } = await store(500);
  const pool = board(url);
  const lines = await logged(async () => { await pool.keepRunsCapped(); await pool.keepRunsCapped(); });
  assert.equal(bodies.length, 2);
  assert.equal(lines.filter((line) => line.includes("the board's figures could not be sent")).length, 1);
});

test("HEY-497: one send holds the figures of the slots and of how work flows", async () => {
  const stand = await store();
  const made = poolFixture({ tickets: { monitoring: { metrics: stand.url } } });
  const context = newPoolContext(made.store, made.deps({}));
  keepAnswer(context.settings.stateDir, answerOf());
  await publishBoardFigures(context);
  await flowReadsSettled(context);
  assert.ok(stand.bodies[0].includes("atomaut_slots_used"));
  assert.ok(stand.bodies[0].includes("opened_to_first_review"));
});

test("HEY-675: one send holds the figures of triage", async () => {
  const { url, bodies } = await store();
  await board(url).keepRunsCapped();
  assert.ok(bodies[0].includes("atomaut_triage_held_findings"));
});

test("HEY-677: the service's processor seconds go with the board's other figures", async () => {
  const { url, bodies } = await store();
  const pool = board(url, { boardLoad: () => ({ minutes: [], share: null, ownStalls: [], serviceCpuUsec: 1_000_000 }) });
  await logged(() => pool.keepRunsCapped());
  assert.match(bodies[0], /atomaut_board_cpu_seconds_total/);
});
