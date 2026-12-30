/**
 * Tests of the addresses the page is given: the terminal address from the exposure, and the pattern a ticket's plan is named by.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createFakeExposure } from "../../plugins/fakes/exposure.ts";
import { refusal } from "../board-routes/local-http.ts";
import type { ConfigView } from "../read-routes/page-reads.ts";
import { board, sayingOnStderr } from "./board-fixture.ts";
import type { BoardFixtureOptions } from "./board-fixture.types.ts";
import type { ExposurePorts, TerminalConfig } from "./page-addresses.types.ts";

test("the page is given the machine's terminal address, or null when it serves none", async () => {
  const [, config] = await board().api("GET", "/api/config", { body: {} }) as [number, TerminalConfig];
  assert.equal(config.terminal, null);
});

test("the page is given the pattern a ticket's plan is named by, or null when the machine names none", async () => {
  const [, none] = await board().api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(none.plan, null);
  const [, named] = await board({ port: 4747, ticketSettings: { plan: String.raw`-plan-[^/]*\.md$` } }).api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(named.plan, String.raw`-plan-[^/]*\.md$`);
});

const LOOPBACK_TERMINAL = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";
const tailnetTerminalOf = (port: number) => `https://agents.tail1234.ts.net:${port}/?ws={workspace}&pane={pane}&view=terminal`;
const terminalOf = async (served: ReturnType<typeof board>) => {
  const [, config] = await served.api("GET", "/api/config", { body: {} }) as [number, TerminalConfig];
  return config.terminal;
};
/**
 * The terminal address the page is given, for a board with these settings and dependencies.
 * @param ticketSettings the tickets block of the host file
 * @param extra the board's dependencies, beside the fakes
 */
const terminalWith = (ticketSettings: Record<string, unknown>, extra: BoardFixtureOptions["extra"] = {}) => terminalOf(board({ port: 4747, ticketSettings, extra }));
/**
 * The exposure the board is given: a named one serves the page and the terminal on ports of its own; the default fake serves nothing.
 * @param name the machine's name in the exposure, or left out for one that serves nothing
 * @param ports the page's and the terminal's ports, when the exposure serves them on ports of its own
 */
const exposureOf = (name?: string, ports?: ExposurePorts) => ({ exposure: createFakeExposure({ name, ports }) });

test("with an exposure that serves the terminal under a name, the page is handed its address, unless the stored one names another machine", async () => {
  assert.equal(await terminalWith({ terminal: LOOPBACK_TERMINAL }, exposureOf("agents.tail1234.ts.net")), tailnetTerminalOf(9444), "a loopback address is replaced");
  assert.equal(await terminalWith({}, exposureOf("agents.tail1234.ts.net")), tailnetTerminalOf(9444), "an absent address is the exposure's");
  assert.equal(await terminalWith({}, exposureOf("agents.tail1234.ts.net", { ui: 9443, terminal: 9555 })), tailnetTerminalOf(9555), "the terminal's port is the exposure's");
  const other = "https://other.example.ts.net/?ws={workspace}&pane={pane}&view=terminal";
  assert.equal(await terminalWith({ terminal: other }, exposureOf("agents.tail1234.ts.net")), other, "another machine's address is kept");
  const nameless = Object.assign(createFakeExposure({ name: "agents.tail1234.ts.net" }), { machineName: async () => null });
  assert.equal(await terminalWith({ terminal: LOOPBACK_TERMINAL }, { exposure: nameless }), LOOPBACK_TERMINAL, "a name that cannot be read hands over the stored address");
  assert.equal(await terminalWith({ terminal: LOOPBACK_TERMINAL }, exposureOf()), LOOPBACK_TERMINAL, "an exposure that serves nothing changes nothing");
  assert.equal(await terminalWith({ terminal: LOOPBACK_TERMINAL }), LOOPBACK_TERMINAL, "and a board given none serves on loopback");
});

/**
 * The address the page is given by `/api/page-address`, for a board with these settings and dependencies.
 * @param ticketSettings the tickets block of the host file
 * @param extra the board's dependencies, beside the fakes
 */
async function pageAddressWith(ticketSettings: Record<string, unknown>, extra: BoardFixtureOptions["extra"] = {}): Promise<unknown> {
  const [, page] = await board({ port: 4747, ticketSettings, extra }).api("GET", "/api/page-address", { body: {} });
  return page;
}

test("A11-480: the board answers its page's address from its exposure: the tailnet address for the page's port, else the loopback one", async () => {
  assert.deepEqual(await pageAddressWith({}, exposureOf("agents.tail1234.ts.net")), { page: "https://agents.tail1234.ts.net:9443/", reach: "tailnet" });
  assert.deepEqual(await pageAddressWith({ uiPort: 4800 }, exposureOf()), { page: "http://127.0.0.1:4800/", reach: "loopback" });
});

test("an exposure that serves nothing is never asked for a name, and the name that cannot be read is said once", async () => {
  const local = createFakeExposure();
  await terminalWith({ terminal: LOOPBACK_TERMINAL }, { exposure: local });
  assert.deepEqual(local.calls, [], "loopback needs no name");
  const said: string[] = [];
  await sayingOnStderr(said, async () => {
    const served = board({ port: 4747, ticketSettings: { terminal: LOOPBACK_TERMINAL }, extra: { exposure: Object.assign(createFakeExposure({ name: "agents.tail1234.ts.net" }), { machineName: async () => null }) } });
    await terminalOf(served);
    await terminalOf(served);
  });
  assert.deepEqual(said, ["ticket:serve: the exposure cannot name this machine (is it running?), so the board is handed the stored terminal address\n"]);
});

test("the instance answers no tailnet Host: it is reached on its loopback alone", () => {
  assert.match(refusal({ headers: { host: "agents.tail1234.ts.net:4747" }, method: "GET" }, 4747) ?? "", /answers only to its own host/);
});
