/**
 * module: the board `crash.e2e.test.ts` ends by a signal (HEY-274), a process of its own: `node crash-child-fixture.ts <folder> answered|waiting`
 *
 * `answered` queues NBF-2, reads NBF-1's state, answers a write, and then says so. `waiting` leaves the reading waiting, and says so. The first `set` of a board is always saved, so each makes one that changes nothing first. Both then stay up until they are ended.
 */
import { join } from "node:path";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { saveQueue } from "./queue.ts";
import { createBoard, type BoardDependencies } from "../server.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import { queueOf, ticketOf, withFields } from "./queue-fixture.ts";
import { flushAtExit } from "./store.ts";

const [directory, mode] = process.argv.slice(2);
const queuePath = join(directory, "queue.json");
saveQueue(queuePath, queueOf("NBF-1"));
const pool = { tick: async () => undefined } as unknown as NonNullable<BoardDependencies["pool"]>;
const board = createBoard({ settings: parseTicketSettings({ clones: { demo: "/r/demo" }, stateDir: directory, tickets: {} }), source: createFakeTracker([]), codeHost: createFakeCodeHost(), key: "a".repeat(48),
  queuePath, choicePath: join(directory, "choice.json"), pool, version: null, next: () => null });
flushAtExit(board.store, (line) => void process.stderr.write(`${line}\n`));
process.on("SIGTERM", () => process.exit(143));
board.store.set(board.store.get());
if (mode === "answered") board.queueTickets([ticketOf("NBF-2")], { model: "opus", effort: "high" }, { plan: false });
board.store.set(withFields(board.store.get(), "NBF-1", { trackerState: "completed" }));
if (mode === "answered") await board.api("POST", "/api/no-such-route", { body: {} });
process.stdout.write(`${mode}\n`);
setInterval(() => undefined, 1_000);
