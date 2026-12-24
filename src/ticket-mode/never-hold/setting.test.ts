// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the setting's reader and a pass of the pool with everything injected
/** module: HEY-319 -- `tickets.neverHold`: what is accepted, what is refused, and how a pass stamps it on the queue */
import assert from "node:assert/strict";
import { test } from "node:test";
import { poolFixture } from "../pool/pool-fixture.ts";
import { parseTicketSettings } from "../settings/settings.ts";

const clones = { "agent-org": "/repos/agent-org" };
const read = (neverHold: unknown) => parseTicketSettings({ clones, tickets: { neverHold } }, { home: "/home/me" }).neverHold;

test("HEY-319: a folder and everything under it, one file, and either for one repository are accepted", () => {
  const entries = ["middleware/results/**", "data/a.json", "agent-org:results/**"];
  assert.deepEqual(read(entries), entries);
  assert.deepEqual(parseTicketSettings({ clones }, { home: "/home/me" }).neverHold, [], "none by default");
});

test("HEY-319: any other form refuses the start, naming the setting", () => {
  for (const entry of ["**", "a/*", "a/*.json", "a/**/b", "/abs/**", "../a", "a/../b", "", "a/", "nope:a/**", "agent-org:", 3]) {
    assert.throws(() => read([entry]), /`tickets\.neverHold\[0\]` in the host file must be/, JSON.stringify(entry));
  }
  assert.throws(() => read("middleware/results/**"), /`tickets\.neverHold` in the host file must be a list/);
});

test("HEY-319: a pass stamps the entries on each run, and clears the stamp when the setting is gone", async () => {
  const made = poolFixture({ keys: ["NBF-1"], tickets: { neverHold: ["results/**"] } });
  await made.pool.tick();
  assert.deepEqual(made.entry("NBF-1").neverHold, ["results/**"]);
  const unset = poolFixture({ keys: ["NBF-1"] });
  unset.store.set({ ...unset.store.get(), entries: unset.store.get().entries.map((entry) => ({ ...entry, neverHold: ["results/**"] })) });
  await unset.pool.tick();
  assert.equal("neverHold" in unset.entry("NBF-1"), false);
});
