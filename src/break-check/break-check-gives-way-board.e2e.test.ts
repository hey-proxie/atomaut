/** HEY-575: a check under a `budget run` parks its lease for an ask of the board that has waited long, and books it again over the same connection */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { SLOT_DIR_ENV, SLOT_ENV } from "../suite-slots/suite-slots-program.ts";
import { readLines, sendLine } from "../ticket-mode/jobserver/lines.ts";
import { jobserverSocket } from "../ticket-mode/jobserver/socket.ts";
import { assertLines, bareRepository, checked, faultsFile, restoreAfterEach } from "./own-forms.e2e.test.support.ts";

const skip = process.platform !== "linux" && "suite slots are taken on Linux only";
restoreAfterEach("CI", SLOT_ENV, SLOT_DIR_ENV);

/** A board with one ask that has waited 100 seconds until a lease is parked: `asked` is what it was asked, by operation, process and connection. */
function fakeBoard() {
  const asked: string[] = [];
  let connections = 0;
  let isParked = false;
  const server = createServer((socket: Socket) => {
    const at = (connections += 1);
    readLines(socket, (message) => {
      const op = String(message?.op);
      if (op !== "budget") asked.push(`${op} of ${String(message?.pid)} on ${at}`);
      isParked ||= op === "park";
      sendLine(socket, { ok: true, budget: {}, waiting: isParked ? [] : [{ name: "a long ask", unit: null, since: 1, waitedMs: 100_000, reason: "no cores" }] });
    });
  });
  return { asked, server };
}

const listening = async (server: Server, path: string): Promise<void> => new Promise((done) => void server.listen(path, done));

/** A state directory under `/tmp`: a socket path holds 107 bytes, and a test's own temporary directory is longer than that. */
const shortStateDirectory = (): string => temporaryDirectory("bc-board-", "/tmp");

test("HEY-575: a long ask of the board is given the lease, which is booked again on the connection that parked it", { skip, timeout: 60_000 }, async () => {
  delete process.env.CI;
  Reflect.deleteProperty(process.env, SLOT_ENV);
  process.env[SLOT_DIR_ENV] = temporaryDirectory("break-check-slots-");
  const state = shortStateDirectory();
  const host = join(state, "host.json");
  writeFileSync(host, JSON.stringify({ stateDir: state }));
  const { asked, server } = fakeBoard();
  await listening(server, jobserverSocket(state));
  const root = bareRepository({ "value.mjs": "export const value = 1;\n", "faults.json": faultsFile([["two", "value.mjs", "1", "2"]]) });
  const argv = ["--faults", "faults.json", "--", "node", "-e", "import('./value.mjs').then(({ value }) => process.exit(value === 1 ? 0 : 1))"];
  const { report } = await checked(root, argv, { environment: { ATOMAUT_HOST: host, ATOMAUT_BUDGET_RUN: "4242:made-up", ATOMAUT_BUDGET_JOBS: "1" } });
  server.close();
  assert.deepEqual(asked.map((each) => each.split(" on ", 1)[0]), ["park of 4242", "resume of 4242"]);
  assert.equal(new Set(asked.map((each) => each.split(" on ", 2)[1])).size, 1, asked.join(','));
  assertLines(report, "break-check: gives way to a long ask", "It gave way to other runs once", "1 faults, 1 tried, 1 caught");
});
