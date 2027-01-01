import assert from "node:assert/strict";
import { test } from "node:test";

import type { Sources } from "./figures.types.ts";
import { repositoriesByTicket } from "./samples.ts";

const TICKETS = 20_000;

test("HEY-660: each ticket's repositories are named in full without searching every event's name for every ticket", () => {
  const events = Array.from({ length: TICKETS }, (_, n) => ({ ticket: `HEY-${n}`, repos: ["hey-proxie/atomaut", "tool"], at: n, kind: "queued" }));
  const since = performance.now();
  const named = repositoriesByTicket({ repositories: ["hey-proxie/plugin"], record: { events: [...events, { ticket: "HEY-0", repos: ["hey-proxie/tool", "plugin"], at: 0, kind: "queued" }] } } as unknown as Sources);
  const ms = performance.now() - since;
  assert.deepEqual(named.get("HEY-0"), ["hey-proxie/atomaut", "hey-proxie/tool", "hey-proxie/plugin"]);
  assert.ok(ms < 2000, `took ${Math.round(ms)} ms`);
});
