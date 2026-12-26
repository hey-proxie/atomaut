// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a fake in memory, and the set route is served as it is over a host file in a temporary folder and the fake tracker; no instance, tracker or network is reached
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import type { KeyRow, KeysRead } from "../../ticket-mode/settings-view/settings-key-route.types.ts";
import { settingsKeyRoute } from "../../ticket-mode/settings-view/settings-key-route.ts";
import type { TicketSource } from "../../ticket-mode/ticket-source/source.ts";
import { decisionsOf } from "../../ticket-mode/decisions/ticket-decisions.ts";
import { CONCISE_BYTES } from "../cap.ts";
import { BOARD_START, configTools } from "./config-tools.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import type { Routes } from "../board/fake-board.test.support.types.ts";

const LABEL = "tickets.providers.tracker.ticketLabel";
const row = (over: Partial<KeyRow> & Pick<KeyRow, "key">): KeyRow =>
  ({ file: "host.json", value: "not set", source: "host.json", state: "not set", masked: false, applies: "board", inForce: "in force after the board restarts: ticket:serve and ticket:ui.", why: null, ...over });

/**
 * `config` over a board whose keys route answers `read` for any path, and the calls it was sent.
 * @param toolArguments the arguments given to `config`
 * @param read the keys route's answer
 */
async function readWith(toolArguments: Record<string, unknown>, read: KeysRead) {
  const board = fakeBoard({ [`GET /api/settings/keys${toolArguments.path === undefined ? "" : `?path=${encodeURIComponent(String(toolArguments.path))}`}`]: read as unknown as Routes[string] });
  const [tool] = configTools({ board });
  return { ...(await tool.call(toolArguments)), calls: board.calls };
}

test("answers the masked row: a key path reads as set and masked, as the route answered it, one line per row", async () => {
  const read: KeysRead = { path: "tickets.providers.tracker.key", near: [], rows: [row({ key: "tickets.providers.tracker.key.path", value: "set (masked; the file exists)", masked: true })] };
  const { text, isError, calls } = await readWith({ path: "tickets.providers.tracker.key" }, read);
  assert.equal(isError, undefined);
  assert.equal(text, ["1 setting at tickets.providers.tracker.key:", "tickets.providers.tracker.key.path = set (masked; the file exists) (host.json)", BOARD_START].join("\n"));
  assert.deepEqual(calls, [{ method: "GET", path: "/api/settings/keys?path=tickets.providers.tracker.key" }]);
});

test("a key read only when the board starts says so and names restart_board; a unit's key says restart_board alone does not; many rows say each once, within the cap", async () => {
  const one = await readWith({ path: LABEL }, { path: LABEL, near: [], rows: [row({ key: LABEL })] });
  assert.match(one.text, /\nread only when the board starts: restart_board puts a change in force$/);
  const unit = row({ key: "units.prefix", applies: "unit", inForce: "in force after you reinstall and restart the units this machine installs." });
  const many: KeysRead = { path: null, near: [], rows: [...Array.from({ length: 80 }, (_, n) => row({ key: `tickets.k${n}` })), unit] };
  const { text } = await readWith({}, many);
  assert.ok(Buffer.byteLength(text, "utf8") <= CONCISE_BYTES, "within the cap");
  assert.match(text, /^81 settings:\n/);
  assert.match(text, /and \d+ more: call again with detail: true for all of them\n80 of these: read only when the board starts: restart_board puts a change in force\n1 of these: in force after you reinstall and restart the units this machine installs\. restart_board alone does not put it in force$/);
});

test("a path that names nothing says so, with the keys that start alike; detail answers the rows as JSON", async () => {
  const { text } = await readWith({ path: "tickets.nope" }, { path: "tickets.nope", near: ["tickets.drafts", "tickets.max"], rows: [] });
  assert.equal(text, "no setting at tickets.nope; keys that start alike: tickets.drafts, tickets.max");
  const read: KeysRead = { path: LABEL, near: [], rows: [row({ key: LABEL })] };
  const answer = await readWith({ path: LABEL, detail: true }, read);
  assert.deepEqual(JSON.parse(answer.text), read);
});

/** `config` over the board's own set route, served as it is over a host file in a folder and the fake tracker holding A11-504. */
function overSetRoute() {
  const directory = temporaryDirectory("config-tools-");
  const hostPath = join(directory, "host.json");
  writeFileSync(hostPath, `${JSON.stringify({ clones: { "agent-org": "/r/agent-org" }, stateDir: join(directory, "state"), tickets: { port: 4747, uiPort: 4748, providers: { tracker: { provider: "linear" } } } }, null, 2)}\n`, { mode: 0o600 });
  chmodSync(hostPath, 0o600);
  const tracker = createFakeTracker([fakeTicket("A11-504", { team: "A11" })]);
  const dependencies = { hostPath, exists: existsSync, decision: { source: tracker as TicketSource, now: () => new Date(2026, 11, 5).getTime() }, view: async () => { throw new Error("not read"); } };
  const board = fakeBoard({ "POST /api/settings/set": async (body) => (await settingsKeyRoute(dependencies, { method: "POST", path: "/api/settings/set", body, query: new URLSearchParams() }))! });
  const [tool] = configTools({ board });
  return { hostPath, tracker, tool, board };
}

test("a set: with confirm: true the decision is recorded, the key written, and the answer names the Decisions entry, the backup and restart_board", async () => {
  const { hostPath, tracker, tool, board } = overSetRoute();
  const { text, isError } = await tool.call({ path: LABEL, set: "Ticket mode", ticket: "A11-504", reason: "file_ticket refused every call", who: "the chairman", confirm: true });
  assert.equal(isError, undefined, text);
  assert.equal(text, [`set ${LABEL} in host.json from not set to Ticket mode`, `recorded the decision in A11-504's Decisions under "## Decisions (the chairman, 2026-12-05)"; the old file is kept at ${hostPath}.bak`,
    "read only when the board starts: run restart_board to put it in force"].join("\n"));
  assert.deepEqual(board.calls, [{ method: "POST", path: "/api/settings/set", body: { key: LABEL, value: "Ticket mode", ticket: "A11-504", reason: "file_ticket refused every call", who: "the chairman", confirm: true } }]);
  assert.equal(JSON.parse(readFileSync(hostPath, "utf8")).tickets.providers.tracker.ticketLabel, "Ticket mode");
  assert.match(decisionsOf(tracker.ticketOf("A11-504")?.description ?? "") ?? "", /Set `tickets\.providers\.tracker\.ticketLabel` in host\.json from `not set` to `Ticket mode`: file_ticket refused every call/);
});

test("a set without confirm: true previews: the route is called, nothing is written, and the answer says how to confirm", async () => {
  const { hostPath, tool } = overSetRoute();
  const before = readFileSync(hostPath, "utf8");
  const { text, isError } = await tool.call({ path: LABEL, set: "Ticket mode", ticket: "A11-504" });
  assert.equal(isError, undefined);
  assert.equal(text, [`would set ${LABEL} in host.json from not set to Ticket mode`, "in force after the board restarts: ticket:serve and ticket:ui.",
    "nothing written: call again with confirm: true, which records the change in A11-504's Decisions first"].join("\n"));
  assert.equal(readFileSync(hostPath, "utf8"), before);
});

test("a set the readers refuse answers the route's sentence as a refusal, and writes nothing", async () => {
  const { hostPath, tool } = overSetRoute();
  const before = readFileSync(hostPath, "utf8");
  const { text, isError } = await tool.call({ path: "tickets.max", set: 0, ticket: "A11-504", confirm: true });
  assert.equal(isError, true);
  assert.match(text, /: nothing was written, and no decision was recorded$/);
  assert.equal(readFileSync(hostPath, "utf8"), before);
});

test("a set needs a path and a ticket, refused before the board is called", async () => {
  const { tool, board } = overSetRoute();
  assert.deepEqual(await tool.call({ set: "x", ticket: "A11-504" }), { text: "path must be a non-empty string", isError: true });
  assert.deepEqual(await tool.call({ path: LABEL, set: "x" }), { text: "ticket must be a ticket's key, such as A11-467", isError: true });
  assert.deepEqual(board.calls, []);
});

const textOfSetWith = async (routes: Routes, call: Record<string, unknown>): Promise<string> => {
  const [tool] = configTools({ board: fakeBoard(routes) });
  const answer = await tool.call(call);
  return answer.text;
};

test("a set names each list of runs on its own line, in the preview and in the written answer", async () => {
  const set = { key: LABEL, old: "not set", new: "x", changed: true, applies: "now", inForce: "in force now.", dangerous: null, ticket: "A11-504",
    runsWithoutIt: [{ run: "HEY-1", version: "v0.467.5" }, { run: "HEY-2", version: "v0.464.0" }], runsNotRead: [{ run: "HEY-3", version: "v0.459.5" }] };
  const lines = ["not known to the version of these live runs: HEY-1 (v0.467.5), HEY-2 (v0.464.0). A version from before unknown settings were ignored may refuse the whole host file in the run's ticket:* and pr:* commands",
    "could not tell whether these live runs know it: HEY-3 (v0.459.5)"].join("\n");
  for (const written of [false, true]) {
    const text = await textOfSetWith({ "POST /api/settings/set": { ...set, written } as unknown as Routes[string] }, { path: LABEL, set: "x", ticket: "A11-504", confirm: written });
    assert.ok(text.includes(lines), `written: ${written}`);
  }
});
