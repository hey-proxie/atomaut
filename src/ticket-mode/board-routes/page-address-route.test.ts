/** The tailscale plugin answers for port 443 (`tailnetHosts`) with the name with the port, then the bare name a browser sends. */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the exposure is the in-memory fake (`plugins/fakes/exposure.ts`), never the real tailscale plugin; nothing is spawned and no network is reached
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Exposure } from "../../plugins/contracts/exposure.types.ts";
import { createFakeExposure } from "../../plugins/fakes/exposure.ts";
import { mcpRoutes } from "./mcp-routes.ts";
import { pageAddressOf, pageAddressRoute, UNNAMED_PAGE } from "./page-address-route.ts";
import type { PageAddress, OriginsAsk } from "./page-address-route.types.ts";

const NAME = "agents.tail1234.ts.net";
const UI_PORT = 4748;

/** The route's answer over `exposure`, as `mcpRoutes` serves it. */
const answerOver = (exposure: Exposure | undefined) =>
  mcpRoutes({ source: {} as never, now: () => 0, codeHost: {} as never, repositories: async () => [], pageAddress: () => pageAddressOf(exposure, UI_PORT) }, { method: "GET", path: "/api/page-address", body: {} });

test("an exposure that serves under a name gives the page's tailnet address for the page's port", async () => {
  assert.deepEqual(await answerOver(createFakeExposure({ name: NAME })), [200, { page: `https://${NAME}:9443/`, reach: "tailnet" } satisfies PageAddress]);
  assert.deepEqual(await pageAddressOf(createFakeExposure({ name: NAME, ports: { ui: 8443, terminal: 9444 } }), UI_PORT), { page: `https://${NAME}:8443/`, reach: "tailnet" }, "the page's port is the exposure's");
});

test("a page served on 443 is named by the bare name: the last of the exposure's origins", async () => {
  const on443 = Object.assign(createFakeExposure({ name: NAME, ports: { ui: 443, terminal: 9444 } }), { origins: ({ name, port }: OriginsAsk) => [`https://${name}:${port}`, `https://${name}`] });
  assert.deepEqual(await pageAddressOf(on443, UI_PORT), { page: `https://${NAME}/`, reach: "tailnet" });
});

test("an exposure that serves nothing, or none at all, gives the page's loopback address, and is never asked for a name", async () => {
  const loopbackOnly = createFakeExposure({ name: null });
  assert.deepEqual(await answerOver(loopbackOnly), [200, { page: `http://127.0.0.1:${UI_PORT}/`, reach: "loopback" }]);
  assert.deepEqual(loopbackOnly.calls, []);
  assert.deepEqual(await pageAddressOf(undefined, UI_PORT), { page: `http://127.0.0.1:${UI_PORT}/`, reach: "loopback" });
});

test("an exposure that serves but cannot name the machine gives no address, and says to run the doctor", async () => {
  const nameless = Object.assign(createFakeExposure({ name: NAME }), { machineName: async () => null });
  assert.deepEqual(await answerOver(nameless), [200, { page: null, reach: "tailnet", why: UNNAMED_PAGE }]);
  assert.match(UNNAMED_PAGE, /cannot name this machine.*atomaut doctor/);
});

test("a board that makes no address leaves the path to the board's 404, and the route names no other request", async () => {
  assert.equal(await pageAddressRoute({}, "GET", "/api/page-address"), undefined);
  const dependencies = { pageAddress: async (): Promise<PageAddress> => ({ page: "x", reach: "loopback" }) };
  assert.equal(await pageAddressRoute(dependencies, "POST", "/api/page-address"), undefined);
  assert.equal(await pageAddressRoute(dependencies, "GET", "/api/page-addresses"), undefined);
});
