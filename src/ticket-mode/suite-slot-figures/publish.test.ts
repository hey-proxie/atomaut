/** HEY-506: on the board's minute, each run ended idle is logged once, and the suite-slot figures are sent */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { IDLE_ENDS_LOG } from "../../suite-slots/suite-slot-record.ts";
import { LOOK_BACK_MS } from "./publish.ts";
import type { AddressInfo } from "node:net";

const scratch = temporaryDirectoryForFile("slot-publish-");

const endedAt = (at: number, label: string): string => `${new Date(at).toISOString()}\t12\t192000\t0\t${label}\n`;

const errorLines = (lines: readonly string[]): string[] => lines.filter((line) => line.includes("idle and was ended")).map((line) => line.slice(line.indexOf("suite-slots:")).trim());

test("each new idle end is logged once, with no metrics store, and one long before the board's first look is not", async () => {
  const directory = temporaryDirectoryForFile("slot-ends-");
  const log = join(directory, IDLE_ENDS_LOG);
  const now = Date.now();
  writeFileSync(log, endedAt(now - 2 * LOOK_BACK_MS, "old") + endedAt(now - 1000, "ticket HEY-505 · break-check"));
  const pool = poolFixture().restart({ suiteSlotDirectory: directory, now: () => now });
  const first = await logged(async () => { await pool.keepRunsCapped(); await pool.keepRunsCapped(); });
  assert.deepEqual(errorLines(first), ["suite-slots: a run held suite slot 0 idle and was ended after 3m12s in it: ticket HEY-505 · break-check level=error"]);
  writeFileSync(log, endedAt(now, "another"), { flag: "a" });
  assert.deepEqual(errorLines(await logged(async () => { await pool.keepRunsCapped(); })), ["suite-slots: a run held suite slot 0 idle and was ended after 3m12s in it: another level=error"]);
});

test("the figures are sent to the metrics store, beside the board's own", async () => {
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    request.on("end", () => { bodies.push(Buffer.concat(chunks).toString("latin1")); response.writeHead(204).end(); });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.unref();
  const metrics = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const pool = poolFixture({ tickets: { monitoring: { metrics } } }).restart({ suiteSlotDirectory: scratch });
  await pool.keepRunsCapped();
  assert.equal(bodies.filter((body) => body.includes("atomaut_suite_slots_held")).length, 1);
});

test("a board that names no slot folder sends no suite-slot figures", async () => {
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    request.on("data", (chunk: Buffer) => { bodies.push(chunk.toString("latin1")); });
    request.on("end", () => { response.writeHead(204).end(); });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.unref();
  const metrics = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const pool = poolFixture({ tickets: { monitoring: { metrics } } }).restart({});
  const said = await logged(async () => { await pool.keepRunsCapped(); });
  assert.deepEqual(said.filter((line) => line.includes("suite-slot figures")), []);
  assert.equal(bodies.filter((body) => body.includes("atomaut_suite_slot")).length, 0);
});
