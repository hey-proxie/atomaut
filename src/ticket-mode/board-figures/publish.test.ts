// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker and the code host are fakes or throw; the store is a server on loopback
/** HEY-338: the board sends its figures on the minute it keeps runs capped, asking nothing of another service */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { Listening, Run } from "./publish.types.ts";
import type { PoolDeps as PoolDependencies } from "../pool/pool-seams.types.ts";

/** A stand-in store that answers `status` and keeps each request's body. It holds the process open for nothing. */
async function store(status = 204) {
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    request.on("end", () => { bodies.push(Buffer.concat(chunks).toString("latin1")); response.writeHead(status).end(); });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.unref();
  return { bodies, url: `http://127.0.0.1:${(server.address() as Listening).port}` };
}

/** A function that does nothing, which a stand-in service is made of. */
const NOTHING = (): void => {};

/** A function that throws that `service` was asked, whatever is asked of it. */
const asked = (service: string) => (): never => { throw new Error(`${service} was asked`); };

/** A tracker, code host or herdr, the `service`, that throws whatever is asked of it. */
const untouchable = <T>(service: string): T => new Proxy(NOTHING, { get: () => asked(service), apply: asked(service) }) as T;

/** A board that sends to `metrics`, with no tracker, code host or herdr to ask. */
function board(metrics: string | null) {
  const made = poolFixture(metrics === null ? {} : { tickets: { monitoring: { metrics } } });
  return made.restart({ source: untouchable<PoolDependencies["source"]>("the tracker"), codeHost: untouchable<PoolDependencies["codeHost"]>("the code host"), herdr: untouchable<PoolDependencies["herdr"]>("herdr") });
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
  for (const name of ["atomaut_slots_used", "atomaut_slots_total", "atomaut_runs", "atomaut_tickets_queued", "atomaut_tickets_held"]) assert.ok(bodies[0]!.includes(name), name);
  assert.doesNotMatch(bodies[0]!, /NBF-1/);
  assert.deepEqual(lines.filter((line) => line.startsWith("monitoring:")), []);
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
