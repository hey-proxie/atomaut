/**
 * Tests of the addresses the page is given: the terminal address from the exposure, and the pattern a ticket's plan is named by.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { refusal } from "../board-routes/local-http.ts";
import { createFakeExposure } from "../../plugins/fakes/exposure.ts";
import { board, sayingOnStderr } from "./board-fixture.ts";

test("the page is given the machine's terminal address, or null when it serves none", async () => {
  const [, config] = await board().api("GET", "/api/config", { body: {} }) as [number, any];
  assert.equal(config.terminal, null);
});

test("the page is given the pattern a ticket's plan is named by, or null when the machine names none", async () => {
  const [, none] = await board().api("GET", "/api/config", { body: {} }) as [number, any];
  assert.equal(none.plan, null);
  const [, named] = await board({ port: 4747, ticketSettings: { plan: "-plan-[^/]*\\.md$" } }).api("GET", "/api/config", { body: {} }) as [number, any];
  assert.equal(named.plan, "-plan-[^/]*\\.md$");
});

const LOOPBACK_TERMINAL = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";
const tailnetTerminalOf = (port: number) => `https://agents.tail1234.ts.net:${port}/?ws={workspace}&pane={pane}&view=terminal`;
const terminalOf = async (b: ReturnType<typeof board>) => ((await b.api("GET", "/api/config", { body: {} }))[1] as { terminal: string | null }).terminal;
/**
 * The exposure the board is given: a named one serves the page and the terminal on ports of its own; the default fake serves nothing.
 * @param name the machine's name in the exposure, or null for one that serves nothing
 * @param ports the page's and the terminal's ports, when the exposure serves them on ports of its own
 * @param ports.ui the port the page is served on
 * @param ports.terminal the port the terminal is served on
 */
const exposureOf = (name: string | null, ports?: { ui: number; terminal: number }) => ({ exposure: createFakeExposure(name, ports) });

test("with an exposure that serves the terminal under a name, the page is handed its address, unless the stored one names another machine", async () => {
  assert.equal(await terminalOf(board({ port: 4747, ticketSettings: { terminal: LOOPBACK_TERMINAL }, extra: exposureOf("agents.tail1234.ts.net") })), tailnetTerminalOf(9444), "a loopback address is replaced");
  assert.equal(await terminalOf(board({ port: 4747, ticketSettings: {}, extra: exposureOf("agents.tail1234.ts.net") })), tailnetTerminalOf(9444), "an absent address is the exposure's");
  assert.equal(await terminalOf(board({ port: 4747, ticketSettings: {}, extra: exposureOf("agents.tail1234.ts.net", { ui: 9443, terminal: 9555 }) })), tailnetTerminalOf(9555), "the terminal's port is the exposure's");
  const other = "https://other.example.ts.net/?ws={workspace}&pane={pane}&view=terminal";
  assert.equal(await terminalOf(board({ port: 4747, ticketSettings: { terminal: other }, extra: exposureOf("agents.tail1234.ts.net") })), other, "another machine's address is kept");
  const nameless = Object.assign(createFakeExposure("agents.tail1234.ts.net"), { machineName: async () => null });
  assert.equal(await terminalOf(board({ port: 4747, ticketSettings: { terminal: LOOPBACK_TERMINAL }, extra: { exposure: nameless } })), LOOPBACK_TERMINAL, "a name that cannot be read hands over the stored address");
  assert.equal(await terminalOf(board({ port: 4747, ticketSettings: { terminal: LOOPBACK_TERMINAL }, extra: exposureOf(null) })), LOOPBACK_TERMINAL, "an exposure that serves nothing changes nothing");
  assert.equal(await terminalOf(board({ port: 4747, ticketSettings: { terminal: LOOPBACK_TERMINAL } })), LOOPBACK_TERMINAL, "and a board given none serves on loopback");
});

test("A11-480: the board answers its page's address from its exposure: the tailnet address for the page's port, else the loopback one", async () => {
  const pageOf = async (b: ReturnType<typeof board>) => (await b.api("GET", "/api/page-address", { body: {} }))[1];
  assert.deepEqual(await pageOf(board({ port: 4747, ticketSettings: {}, extra: exposureOf("agents.tail1234.ts.net") })), { page: "https://agents.tail1234.ts.net:9443/", reach: "tailnet" });
  assert.deepEqual(await pageOf(board({ port: 4747, ticketSettings: { uiPort: 4800 }, extra: exposureOf(null) })), { page: "http://127.0.0.1:4800/", reach: "loopback" });
});

test("an exposure that serves nothing is never asked for a name, and the name that cannot be read is said once", async () => {
  const local = createFakeExposure();
  await terminalOf(board({ port: 4747, ticketSettings: { terminal: LOOPBACK_TERMINAL }, extra: { exposure: local } }));
  assert.deepEqual(local.calls, [], "loopback needs no name");
  const said: string[] = [];
  await sayingOnStderr(said, async () => {
    const served = board({ port: 4747, ticketSettings: { terminal: LOOPBACK_TERMINAL }, extra: { exposure: Object.assign(createFakeExposure("agents.tail1234.ts.net"), { machineName: async () => null }) } });
    await terminalOf(served);
    await terminalOf(served);
  });
  assert.deepEqual(said, ["ticket:serve: the exposure cannot name this machine (is it running?), so the board is handed the stored terminal address\n"]);
});

test("the instance answers no tailnet Host: it is reached on its loopback alone", () => {
  assert.match(refusal({ headers: { host: "agents.tail1234.ts.net:4747" }, method: "GET" }, 4747) ?? "", /answers only to its own host/);
});
