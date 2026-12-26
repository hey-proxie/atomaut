// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the source is read off disk, and the one server is a stand-in on 127.0.0.1; no instance starts
import type { ListeningPort } from "./loop-load-routes.types.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { portApartFrom, readRounds, ROUTES } from "../../../scripts/loop-load-program.ts";

const TICKET_MODE = dirname(dirname(fileURLToPath(import.meta.url)));

/** Every `GET /api/*` path the instance's route modules answer, read from their source: `method === "GET" && path === "…"`, and a module's own `method !== "GET" || path !== "…"`. */
function getRoutesInSource(): Set<string> {
  const files = readdirSync(TICKET_MODE, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
  const found = new Set<string>();
  for (const file of files) {
    const text = readFileSync(join(TICKET_MODE, file), "utf8");
    for (const match of text.matchAll(/method (?:===|!==) "GET" (?:&&|\|\|) path (?:===|!==) "(\/api\/[^"]+)"/g)) found.add(match[1]);
  }
  return found;
}

test("the load script reads every GET route the instance answers, and no route it does not", () => {
  const inSource = getRoutesInSource();
  assert.ok(inSource.has("/api/config") && inSource.has("/api/people"), `the source scan finds the routes: ${[...inSource].join(", ")}`);
  const read = new Set(ROUTES.map((route) => route.split("?", 1)[0]));
  assert.deepEqual([...inSource].filter((route) => !read.has(route)), [], "a route the script does not time");
  assert.deepEqual([...read].filter((route) => !inSource.has(route)), [], "a route the instance does not answer");
  assert.ok(ROUTES.some((route) => route.startsWith("/api/tickets?assignee=")), "the Assignee scope's page of /api/tickets, its own branch of the route");
});

test("a throwaway instance's second port is never its first, though a port just let go may be given out again", async () => {
  const givenOut = [36991, 36991, 40000];
  assert.equal(await portApartFrom(36991, async () => givenOut.shift() ?? 0), 40000);
});

async function listenOnLoopback(server: Server): Promise<number> {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as ListeningPort;
  return port;
}

async function assertRoundsEndInTime(port: number): Promise<void> {
  const started = Date.now();
  const { rounds, routes } = await readRounds(port, { rounds: 20, forMs: 500 });
  assert.ok(rounds >= 1 && rounds <= 2, `${rounds} rounds`);
  assert.ok(Date.now() - started < 3_000, "the run ended soon after its time was up");
  assert.equal(routes.length, ROUTES.length);
  assert.ok(routes.every((route) => route.p50Ms >= 250), "each read was timed as the stand-in held it");
}

test("no round starts after the read phase's time is up, so an instance that holds every read still ends the run", async () => {
  const server = createServer((_request, response) => { setTimeout(() => response.end("{}"), 300); });
  const port = await listenOnLoopback(server);
  try {
    await assertRoundsEndInTime(port);
  } finally {
    await new Promise<void>((done) => { server.close(() => done()); });
  }
});
