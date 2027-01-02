import assert from "node:assert/strict";
import { test } from "node:test";

import { parseServeStatus, portState } from "../../plugins/tailscale/tailnet.ts";
import { tracePagesAddress } from "./trace-pages-address.ts";

const WEBHOOK = { "/webhook": { Proxy: "http://127.0.0.1:8787" } };
const PAGES = { "/": { Proxy: "http://127.0.0.1:8788" } };

/**
 * An exposure that serves these ports of `box`, read as the tailscale plugin reads them.
 * @param web the handlers of each served address
 */
function exposureOf(web: Record<string, unknown>) {
  const text = JSON.stringify({ Web: Object.fromEntries(Object.entries(web).map(([address, Handlers]) => [address, { Handlers }])) });
  const status = parseServeStatus(text);
  assert.ok(status !== null);
  return { served: () => Object.keys(status.web), portState: (port: number, local: number) => portState(status, "box", { port, local }) };
}

test("the address is the one that proxies to the trace pages, not the first served", () => {
  assert.equal(tracePagesAddress(exposureOf({ "box:443": WEBHOOK, "box:8443": PAGES })), "box:8443");
});

test("no served address that leads to the trace pages is said, and no other address is given", () => {
  for (const web of [{ "box:443": WEBHOOK }, {}]) {
    assert.throws(() => tracePagesAddress(exposureOf(web)), /no address the exposure serves leads to the trace pages on 127\.0\.0\.1:8788/);
  }
});
