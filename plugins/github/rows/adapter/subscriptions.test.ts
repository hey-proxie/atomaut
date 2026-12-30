/** Which published hints a subscriber is told of. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { PortEvent } from "../../../../src/ticket-port/port.types.ts";
import { githubTicketAdapter, ROW, SCOPE } from "./adapter.test.support.ts";

test("#484 adapter: subscribe delivers a published hint to a matching handler only, and cancels", () => {
  const adapter = githubTicketAdapter({ scope: SCOPE, run: () => "" });
  const seen: string[] = [];
  const cancel = adapter.subscribe({ kinds: ["state-changed"], ref: ROW }, (received: PortEvent) => { seen.push(received.kind); });
  const event = (kind: PortEvent["kind"], id = 484): PortEvent => ({ kind, ref: { ...ROW, id }, at: "2026-10-10T00:00:00Z", actor: null });
  adapter.publish(event("state-changed"));
  adapter.publish(event("flag-added"));
  adapter.publish(event("state-changed", 485));
  assert.deepEqual(seen, ["state-changed"], "another kind and another item are not delivered");
  cancel();
  adapter.publish(event("state-changed"));
  assert.deepEqual(seen, ["state-changed"], "a cancelled handler hears nothing");
});
