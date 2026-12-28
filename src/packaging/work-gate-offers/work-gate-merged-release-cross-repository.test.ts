/**
 * The host declaration the clones test writes is one that host-config.ts accepts, so `cloneOfKey` reads it through that reader.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { cloneOfKey } from "../../claim-stall/stall-causes-and-claim-readings.ts";
const CLONE = "/home/agent/repos/agent-org";

test("#3453 (5) `host.json`'s clones: a declared key answers, an undeclared one and an unreadable file are REFUSALS naming the file", () => {
    const file = (clones: object) => JSON.stringify({ schema: 1, home: "/h", binDir: "/h/bin", primary: "p", projects: [{ id: "p", checkout: "/h/p" }],
    gh: { workers: "/h/w", leads: "/h/l", leadsHeader: [], leadsWorkspaces: [] }, clones });
  const declared = cloneOfKey("agent-org", { path: "/h.json", read: (() => file({ "agent-org": CLONE })) as never });
  const absent = cloneOfKey("agent-org", { path: "/h.json", read: (() => file({})) as never });
  const unreadable = cloneOfKey("agent-org", { path: "/h.json", read: (() => { throw new Error("ENOENT"); }) as never });
  assert.ok("clone" in declared && declared.clone === CLONE, JSON.stringify(declared));
  assert.match("refusal" in absent ? absent.refusal : "", /declares no absolute `clones\.agent-org` path/);
  assert.match("refusal" in unreadable ? unreadable.refusal : "", /\/h\.json cannot be read as the host declaration/);
});
